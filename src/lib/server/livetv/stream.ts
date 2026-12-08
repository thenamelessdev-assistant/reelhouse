// Restreams a live channel as local HLS with ffmpeg. One ffmpeg per channel, shared by its viewers.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { config } from '../config.ts';
import { getSetting } from '../db.ts';
import { log } from '../log.ts';
import { isPublicUrl } from './address.ts';
import type { Source } from './m3u.ts';
import { activeTranscodes, useLiveTranscodeCount } from '../stream/hls.ts';
import { resolveVariant, type Variant } from './variant.ts';

const exec = promisify(execFile);

const IDLE_VIEWER = 45_000;
const STALLED = 45_000;
const START_TIMEOUT = 25_000;
const START_BUDGET = 50_000;

export class LiveError extends Error {}
export class LiveBusy extends LiveError {}
/** Ended on purpose: the player must not reconnect by itself. */
export class LiveStopped extends LiveError {}

const OFFLINE = 'This channel is not responding. It may be offline or blocked in your region.';

const root = () => path.join(config.cacheDir, 'live');

/** Network access only: a playlist must not be able to make ffmpeg read local files. */
export function inputArgs(source: Source): string[] {
	const args = ['-protocol_whitelist', 'http,https,tcp,tls,crypto', '-rw_timeout', '15000000'];
	if (source.userAgent) args.push('-user_agent', source.userAgent);
	if (source.referrer) args.push('-referer', source.referrer);
	return args;
}

// Many IPTV playlists name segments "seg.php?n=1" or "0.jpg". Only valid for HLS inputs;
// the protocol whitelist still applies.
const hlsArgs = (source: Variant & Source) => (source.isHls ? ['-extension_picky', '0', '-allowed_segment_extensions', 'ALL', '-allowed_extensions', 'ALL'] : []);

interface Picked {
	video: number | null;
	audio: number | null;
	copyVideo: boolean;
}

// Enough to identify the codecs; the defaults wait several seconds longer.
const ANALYZE = ['-analyzeduration', '1500000', '-probesize', '3000000'];

/* eslint-disable @typescript-eslint/no-explicit-any */
/** From a probe, the best variant up to 1080p and the audio that belongs to it. */
export function pickStreams(data: any): Picked | null {
	const streams: any[] = data.streams ?? [];
	const rank = (s: any) => (s.height > 1080 ? -s.height : (s.height ?? 0));
	const video = streams.filter((s) => s.codec_type === 'video' && !s.disposition?.attached_pic).sort((a, b) => rank(b) - rank(a))[0];
	const program = (data.programs ?? []).find((p: any) => p.streams?.some((s: any) => s.index === video?.index));
	const audios = streams.filter((s) => s.codec_type === 'audio');
	const audio = audios.find((a) => program?.streams.some((s: any) => s.index === a.index)) ?? audios[0];
	if (!video && !audio) return null;
	return { video: video?.index ?? null, audio: audio?.index ?? null, copyVideo: video?.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(video.pix_fmt) };
}

export function liveArgs(source: Source & Variant, picked: Picked, dir: string): string[] {
	const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-fflags', '+genpts+discardcorrupt'];
	// Read at playback speed: a finite or looped source would otherwise be swallowed in seconds.
	const input = (url: string) => args.push(...inputArgs(source), ...hlsArgs(source), ...ANALYZE, '-readrate', '1', '-readrate_initial_burst', '30', '-i', url);
	input(source.url);
	if (source.audioUrl) input(source.audioUrl);
	if (picked.video !== null) {
		args.push('-map', `0:${picked.video}`);
		if (picked.copyVideo) args.push('-c:v', 'copy');
		else {
			args.push('-vf', 'yadif=deint=interlaced,scale=-2:trunc(min(1080\\,ih)/2)*2,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
			args.push('-maxrate', '6000k', '-bufsize', '12000k', '-force_key_frames', 'expr:gte(t,n_forced*4)');
		}
	}
	const audio = source.audioUrl ? '1:a:0' : picked.audio !== null ? `0:${picked.audio}` : null;
	if (audio) args.push('-map', audio, '-c:a', 'aac', '-ac', '2', '-b:a', '160k', '-af', 'aresample=async=1');
	args.push('-sn', '-dn', '-max_muxing_queue_size', '2048', '-f', 'hls', '-hls_time', '4', '-hls_list_size', '8', '-hls_delete_threshold', '4');
	args.push('-hls_flags', 'delete_segments+temp_file+omit_endlist', '-hls_segment_filename', path.join(dir, '%d.ts'), path.join(dir, 'index.m3u8'));
	return args;
}

interface Live {
	id: string;
	channelId: number;
	name: string;
	dir: string;
	proc: ChildProcess | null;
	transcoding: boolean;
	started: number;
	viewers: Map<string, { userId: number; seen: number }>;
	ready: Promise<void>;
	closed: boolean;
	abort: AbortController;
}

const sessions = new Map<string, Live>();
// Viewers the server removed on purpose, so their players are told not to come back.
const evicted = new Set<string>();

function evict(viewers: Iterable<string>) {
	if (evicted.size > 1000) evicted.clear();
	for (const viewer of viewers) evicted.add(viewer);
}

const limit = (key: string, fallback: number) => Math.max(1, Number(getSetting(key, String(fallback))) || fallback);

function destroy(live: Live) {
	live.closed = true;
	live.abort.abort();
	live.proc?.kill('SIGKILL');
	sessions.delete(live.id);
	rmSync(live.dir, { recursive: true, force: true });
}

async function probeSource(source: Source & Variant, signal: AbortSignal) {
	const { stdout } = await exec(
		config.ffprobe,
		['-v', 'error', ...inputArgs(source), ...hlsArgs(source), ...ANALYZE, '-print_format', 'json', '-show_programs', '-show_streams', '-i', source.url],
		{ timeout: 15_000, maxBuffer: 8 * 1024 * 1024, signal, killSignal: 'SIGKILL' }
	);
	return pickStreams(JSON.parse(stdout));
}

async function segmentCount(live: Live) {
	const text = await readFile(path.join(live.dir, 'index.m3u8'), 'utf8').catch(() => '');
	return text.split('#EXTINF').length - 1;
}

export const liveTranscodes = (except?: object) => [...sessions.values()].filter((s) => s !== except && s.transcoding && (s.proc || !s.started)).length;

/** Tries one link; true once there is enough to start playing. */
async function attempt(live: Live, source: Source & Variant): Promise<boolean> {
	let picked: Picked | null;
	try {
		picked = await probeSource(source, live.abort.signal);
	} catch {
		return false;
	}
	if (!picked || live.closed) return false;
	live.transcoding = picked.video !== null && !picked.copyVideo;
	if (live.transcoding && liveTranscodes(live) + activeTranscodes() >= limit('max_transcodes', 2)) {
		throw new LiveBusy('The server is already converting as many streams as it allows.');
	}
	rmSync(live.dir, { recursive: true, force: true });
	mkdirSync(live.dir, { recursive: true });
	const proc = spawn(config.ffmpeg, liveArgs(source, picked, live.dir), { stdio: ['ignore', 'ignore', 'pipe'] });
	live.proc = proc;
	let errors = '';
	proc.stderr!.on('data', (d) => (errors = (errors + d).slice(-2000)));
	let exited = false;
	const ended = () => {
		exited = true;
		if (live.proc === proc) live.proc = null;
	};
	proc.on('error', ended);
	proc.on('close', (code) => {
		ended();
		// Stream addresses can contain provider passwords: never log them.
		const reason = errors.trim().split('\n').at(-1)?.replace(/https?:\/\/\S+/gi, '<stream>');
		if (code && !live.closed) log.warn(`Live TV: "${live.name}" stopped: ${reason || `ffmpeg exited ${code}`}`);
	});

	const deadline = Date.now() + START_TIMEOUT;
	while (!live.closed && Date.now() < deadline) {
		const count = await segmentCount(live);
		if (count >= 2 || (count >= 1 && exited)) return true;
		if (exited) break;
		await sleep(250);
	}
	// Slow but working streams may only have one segment by the deadline.
	if (!live.closed && !exited && (await segmentCount(live)) >= 1) return true;
	proc.kill('SIGKILL');
	live.proc = null;
	return false;
}

async function start(live: Live, sources: Source[], publicOnly: boolean) {
	const deadline = Date.now() + START_BUDGET;
	const over = () => live.closed || Date.now() > deadline;
	for (const source of sources) {
		if (over()) break;
		if (publicOnly && !(await isPublicUrl(source.url))) continue;
		const chosen = await resolveVariant(source, live.abort.signal);
		if (publicOnly && !(await isPublicUrl(chosen.url))) continue;
		// If the chosen quality is broken, let ffmpeg look through the whole list instead.
		const fallback = { ...source, isHls: chosen.isHls };
		for (const candidate of chosen.url === source.url ? [chosen] : [chosen, fallback]) {
			if (over()) break;
			if (await attempt(live, candidate)) {
				live.started = Date.now();
				// Time spent starting does not count as the viewer being gone.
				for (const v of live.viewers.values()) v.seen = Date.now();
				return;
			}
		}
	}
	throw new LiveError(OFFLINE);
}

// 3: a channel that is still starting is never "idle".
function makeRoom() {
	const running = [...sessions.values()];
	if (running.length < limit('max_channels', 4)) return;
	const idle = running.find((s) => s.started && [...s.viewers.values()].every((v) => Date.now() - v.seen > 15_000));
	if (!idle) throw new LiveBusy('The server is already showing as many channels as it allows.');
	destroy(idle);
}

/**
 * Joins (or starts) a channel. Resolves when the playlist is ready to be played.
 * The player picks the viewer id, so it can cancel a start it no longer wants.
 */
export async function watch(userId: number, channel: { id: number; name: string; sources: Source[]; publicOnly: boolean }, viewer: string) {
	if (left.has(`${userId}:${viewer}`)) throw new LiveStopped('Playback was cancelled.');
	// A user may watch a few channels at once (several devices) but cannot hoard every slot.
	const mine = [...sessions.values()].flatMap((s) => [...s.viewers].filter(([, v]) => v.userId === userId).map(([id, v]) => ({ s, id, seen: v.seen })));
	mine.sort((a, b) => a.seen - b.seen);
	while (mine.length >= 3) {
		const oldest = mine.shift()!;
		evict([oldest.id]);
		remove(oldest.s, oldest.id);
	}

	let live = [...sessions.values()].find((s) => s.channelId === channel.id && (s.proc || !s.started));
	if (!live) {
		for (const stale of sessions.values()) if (stale.channelId === channel.id) destroy(stale);
		makeRoom();
		const id = randomBytes(16).toString('hex');
		live = { id, channelId: channel.id, name: channel.name, dir: path.join(root(), id), proc: null, transcoding: false, started: 0, viewers: new Map(), ready: Promise.resolve(), closed: false, abort: new AbortController() };
		sessions.set(id, live);
		live.viewers.set(viewer, { userId, seen: Date.now() });
		live.ready = start(live, channel.sources, channel.publicOnly);
		const created = live;
		live.ready.catch(() => destroy(created));
	}
	live.viewers.set(viewer, { userId, seen: Date.now() });
	try {
		await live.ready;
	} catch (error) {
		if (evicted.has(viewer) || left.has(`${userId}:${viewer}`)) throw new LiveStopped('Playback was stopped.');
		throw error;
	}
	if (live.closed || !live.viewers.has(viewer)) throw new LiveStopped('Playback was stopped.');
	return { url: `/api/live/stream/${live.id}/${viewer}/index.m3u8` };
}

function viewing(id: string, viewer: string, userId: number) {
	const live = sessions.get(id);
	return live?.viewers.get(viewer)?.userId === userId ? live : undefined;
}

/** Path of a playlist or segment for a viewer; 'stopped' if the server ended it on purpose. */
export async function liveFile(id: string, viewer: string, userId: number, name: string): Promise<string | null | 'stopped'> {
	if (evicted.has(viewer)) return 'stopped';
	const live = viewing(id, viewer, userId);
	if (!live || !/^(index\.m3u8|\d{1,9}\.ts)$/.test(name)) return null;
	live.viewers.get(viewer)!.seen = Date.now();
	const file = path.join(live.dir, name);
	try {
		const info = await stat(file);
		// A dead ffmpeg leaves a frozen playlist; report it gone so the player reconnects.
		if (name === 'index.m3u8' && !live.proc && Date.now() - info.mtimeMs > 10_000) return null;
		return file;
	} catch {
		return null;
	}
}

// Leaving can arrive before the request that started the stream has been handled.
const left = new Set<string>();

function remove(live: Live, viewer: string) {
	live.viewers.delete(viewer);
	// Stop immediately: many providers allow only one connection at a time.
	if (!live.viewers.size) destroy(live);
}

export function leave(userId: number, viewer: string) {
	if (left.size > 1000) left.clear();
	left.add(`${userId}:${viewer}`);
	for (const live of sessions.values()) if (viewing(live.id, viewer, userId)) remove(live, viewer);
}

export function leaveAll(userId: number) {
	for (const live of sessions.values()) {
		for (const [viewer, v] of live.viewers) {
			if (v.userId !== userId) continue;
			evict([viewer]);
			remove(live, viewer);
		}
	}
}

/** Stopped by an administrator (or Live TV switched off). */
export function stopLive(id?: string) {
	for (const live of sessions.values()) {
		if (id && live.id !== id) continue;
		evict(live.viewers.keys());
		destroy(live);
	}
}

export const liveSessions = () => [...sessions.values()].map((s) => ({ id: s.id, name: s.name, viewers: [...s.viewers.values()].map((v) => v.userId), transcoding: s.transcoding }));

async function sweep() {
	for (const live of sessions.values()) {
		for (const [viewer, v] of live.viewers) if (live.started && Date.now() - v.seen > IDLE_VIEWER) live.viewers.delete(viewer);
		if (live.started && !live.viewers.size) destroy(live);
		else if (live.started && live.proc) {
			const updated = await stat(path.join(live.dir, 'index.m3u8')).then((s) => s.mtimeMs, () => 0);
			if (Date.now() - Math.max(updated, live.started) > STALLED) live.proc?.kill('SIGKILL');
		}
	}
}

export function startLiveStreaming() {
	rmSync(root(), { recursive: true, force: true });
	useLiveTranscodeCount(() => liveTranscodes());
	setInterval(() => void sweep(), 5000).unref();
	process.once('sveltekit:shutdown', () => stopLive());
	process.once('exit', () => stopLive());
}
