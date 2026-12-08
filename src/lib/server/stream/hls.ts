// On-demand HLS: the playlist is complete up front, ffmpeg produces whatever segment is asked for.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { config } from '../config.ts';
import { getSetting } from '../db.ts';
import { log } from '../log.ts';
import { playlist } from './decide.ts';
import { ffmpegArgs, type Job } from './ffargs.ts';

const AHEAD_PAUSE = 20; // segments encoded past the viewer before ffmpeg is suspended
const AHEAD_RESUME = 10;
const KEEP_BEHIND = 40;
const IDLE_STOP = 60_000;
const IDLE_DELETE = 4 * 3_600_000;
const MAX_PER_USER = 4;

export class Busy extends Error {}

const root = () => path.join(config.cacheDir, 'transcodes');

export class Session {
	readonly id = randomBytes(16).toString('hex');
	lastAccess = Date.now();
	private proc: ChildProcess | null = null;
	private done = new Map<number, string>();
	private waiters = new Set<() => void>();
	private startSegment = 0;
	private head = -1;
	private wanted = 0;
	private runs = 0;
	private paused = false;
	private closed = false;
	private failure = '';

	readonly userId: number;
	readonly fileId: number;
	readonly title: string;
	readonly job: Job;
	readonly cuts: number[];
	readonly duration: number;

	constructor(userId: number, fileId: number, title: string, job: Job, cuts: number[], duration: number) {
		this.userId = userId;
		this.fileId = fileId;
		this.title = title;
		this.job = job;
		this.cuts = cuts;
		this.duration = duration;
	}

	get running() {
		return !!this.proc;
	}

	playlist() {
		this.lastAccess = Date.now();
		return playlist(this.cuts, this.duration);
	}

	private wake() {
		for (const w of this.waiters) w();
	}

	private start(segment: number) {
		this.stop();
		const dir = path.join(root(), this.id, String(++this.runs));
		mkdirSync(dir, { recursive: true });
		this.startSegment = segment;
		this.head = segment - 1;
		this.failure = '';
		const proc = spawn(config.ffmpeg, ffmpegArgs(this.job, this.cuts, segment, path.join(dir, '%d.ts')), { stdio: ['ignore', 'pipe', 'pipe'] });
		this.proc = proc;
		let errors = '';
		proc.stderr!.on('data', (d) => (errors = (errors + d).slice(-2000)));
		// ffmpeg prints a segment's file name once that segment is completely written.
		createInterface({ input: proc.stdout! }).on('line', (line) => {
			if (this.proc !== proc) return;
			const n = Number(path.basename(line.trim(), '.ts'));
			if (!Number.isInteger(n)) return;
			this.done.set(n, path.join(dir, `${n}.ts`));
			this.head = n;
			if (n - this.wanted > AHEAD_PAUSE) this.suspend();
			this.prune();
			this.wake();
		});
		const finished = (code: number | null, error?: Error) => {
			if (this.proc !== proc) return;
			this.proc = null;
			this.paused = false;
			if (error || code) {
				this.failure = error?.message ?? (errors.trim().split('\n').at(-1) || `ffmpeg exited ${code}`);
				log.error(`Transcode of "${this.title}" failed: ${this.failure}`);
			}
			this.wake();
		};
		proc.on('error', (error) => finished(null, error));
		// "close" waits for stdout to drain, so the last segment is registered first.
		proc.on('close', (code) => finished(code));
	}

	private suspend() {
		if (this.proc && !this.paused) this.paused = this.proc.kill('SIGSTOP');
	}

	private resume() {
		if (this.proc && this.paused) {
			this.proc.kill('SIGCONT');
			this.paused = false;
		}
	}

	private prune() {
		for (const [n, file] of this.done) {
			if (n < this.wanted - KEEP_BEHIND) {
				this.done.delete(n);
				void rm(file, { force: true });
			}
		}
	}

	stop() {
		const proc = this.proc;
		this.proc = null;
		this.paused = false;
		proc?.kill('SIGKILL');
		this.wake();
	}

	destroy() {
		this.closed = true;
		this.stop();
		rmSync(path.join(root(), this.id), { recursive: true, force: true });
	}

	/** Resolves to the path of a finished segment, or null if it does not exist. */
	async segment(n: number): Promise<string | null> {
		if (n < 0 || n >= this.cuts.length || this.closed) return null;
		this.lastAccess = Date.now();
		this.wanted = n;
		const ready = this.done.get(n);
		if (this.head - n < AHEAD_RESUME) this.resume();
		if (ready) return ready;
		// Restart when seeking backwards or far beyond what is being produced.
		if (!this.proc || n < this.startSegment || n > this.head + 5) {
			makeRoom(this);
			this.start(n);
		}

		const deadline = Date.now() + 60_000;
		while (!this.done.has(n)) {
			if (this.closed || !this.proc || Date.now() > deadline) break;
			this.resume();
			await new Promise<void>((resolve) => {
				const timer = setTimeout(finish, 1000);
				const self = this;
				function finish() {
					clearTimeout(timer);
					self.waiters.delete(finish);
					resolve();
				}
				this.waiters.add(finish);
			});
		}
		const file = this.done.get(n);
		if (file) return file;
		// Hardware encoders fail on unsupported input or missing drivers; software always works.
		if (this.failure && this.job.accel !== 'none' && !this.closed) {
			log.warn(`Hardware transcoding (${this.job.accel}) failed, falling back to software.`);
			this.job.accel = 'none';
			return this.segment(n);
		}
		return null;
	}
}

const sessions = new Map<string, Session>();

const maxTranscodes = () => Math.max(1, Number(getSetting('max_transcodes', '2')) || 2);

// Live TV registers its count here so both kinds of transcode share one limit.
let liveTranscodeCount = () => 0;
export const useLiveTranscodeCount = (count: () => number) => (liveTranscodeCount = count);
export const activeTranscodes = () => [...sessions.values()].filter((s) => s.running && s.job.mode === 'transcode').length;

function makeRoom(next: Session) {
	const mode = next.job.mode;
	// Remuxing copies the video and is far cheaper, so it has its own, higher limit.
	const limit = mode === 'remux' ? maxTranscodes() * 4 : maxTranscodes() - liveTranscodeCount();
	const others = [...sessions.values()].filter((s) => s !== next && s.running && s.job.mode === mode).sort((a, b) => a.lastAccess - b.lastAccess);
	let active = others.length;
	for (const s of others) {
		if (active < limit) return;
		// A session that has not been asked for anything in a while is paused or abandoned.
		if (Date.now() - s.lastAccess > 15_000 || s.userId === next.userId) {
			s.stop();
			active--;
		}
	}
	if (active >= limit) throw new Busy('The server is already running as many streams as it allows.');
}

export function createSession(userId: number, fileId: number, title: string, job: Job, cuts: number[], duration: number): Session {
	const mine = [...sessions.values()].filter((s) => s.userId === userId).sort((a, b) => a.lastAccess - b.lastAccess);
	while (mine.length >= MAX_PER_USER) removeSession(mine.shift()!.id);
	const session = new Session(userId, fileId, title, job, cuts, duration);
	sessions.set(session.id, session);
	return session;
}

export function getSession(id: string, userId: number) {
	const session = sessions.get(id);
	return session?.userId === userId ? session : undefined;
}

export function removeSession(id: string) {
	sessions.get(id)?.destroy();
	sessions.delete(id);
}

export function removeUserSessions(userId: number) {
	for (const s of sessions.values()) if (s.userId === userId) removeSession(s.id);
}

export const activeSessions = () => [...sessions.values()].map((s) => ({ id: s.id, userId: s.userId, title: s.title, mode: s.job.mode, running: s.running, lastAccess: s.lastAccess }));

export function shutdown() {
	for (const s of sessions.values()) s.destroy();
	sessions.clear();
}

export function startStreaming() {
	rmSync(root(), { recursive: true, force: true });
	mkdirSync(root(), { recursive: true });
	setInterval(() => {
		for (const s of sessions.values()) {
			const idle = Date.now() - s.lastAccess;
			if (idle > IDLE_DELETE) removeSession(s.id);
			else if (idle > IDLE_STOP) s.stop();
		}
	}, 10_000).unref();
	process.once('sveltekit:shutdown', shutdown);
	process.once('exit', shutdown);
}
