import path from 'node:path';
import type { User } from './auth.ts';
import { getSetting } from './db.ts';
import { episodeCode, getRow, itemFiles, neighbours } from './library.ts';
import { log } from './log.ts';
import { languageCode } from './parse.ts';
import { playableDuration, type MediaInfo } from './probe.ts';
import { boundaries, decide, pickAudio, QUALITIES, type Capabilities } from './stream/decide.ts';
import type { Accel } from './stream/ffargs.ts';
import { createSession, getSession, removeSession } from './stream/hls.ts';
import { keyframes } from './stream/keyframes.ts';
import { listSubtitles } from './stream/subtitles.ts';

export class PlaybackError extends Error {}

export interface PlayRequest {
	caps: Capabilities;
	fileId?: number | null;
	audio?: number | null;
	quality?: number | null;
	burn?: string | null;
	replaces?: string | null;
	/** Set by the player after a cheaper mode failed to play. */
	transcode?: boolean;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 20) : []);

export async function startPlayback(user: User, itemId: number, request: PlayRequest) {
	const row = getRow(user, itemId);
	if (!row || (row.kind !== 'movie' && row.kind !== 'episode')) throw new PlaybackError('This title is not available.');
	const files = itemFiles(user, itemId);
	const file = files.find((f) => f.id === request.fileId) ?? files[0];
	if (!file) throw new PlaybackError('No video file was found for this title.');
	if (!file.info) throw new PlaybackError('This file could not be read. It may be damaged or still copying.');
	const info = JSON.parse(file.info) as MediaInfo;
	if (!info.video || !info.duration) throw new PlaybackError('This file has no playable video.');

	const caps: Capabilities = { containers: strings(request.caps?.containers), video: strings(request.caps?.video), audio: strings(request.caps?.audio) };
	const duration = playableDuration(info);
	const quality = QUALITIES.find((q) => q === request.quality) ?? null;
	const audio = pickAudio(info, languageCode(user.audioLanguage), request.audio ?? null);
	const subtitles = await listSubtitles(file.path, info, file.id);
	const burn = subtitles.find((s) => s.id === request.burn && s.image && s.index !== undefined) ?? null;
	let mode = request.transcode === true ? 'transcode' : decide({ file: file.path, info, caps, audio, quality, burnSubtitle: !!burn });

	if (request.replaces) {
		if (getSession(request.replaces, user.id)) removeSession(request.replaces);
	}

	const title = row.kind === 'episode' ? `${row.series_title} · ${episodeCode(row)}` : row.title;
	let url = `/api/stream/${file.id}`;
	let sessionId: string | null = null;
	if (mode !== 'direct') {
		let frames: number[] | null = null;
		if (mode === 'remux') {
			try {
				frames = await keyframes(file.id, file.path);
				// Very sparse keyframes would mean huge segments and slow seeking.
				const cuts = boundaries(duration, frames);
				if (cuts.some((c, i) => (cuts[i + 1] ?? duration) - c > 30)) mode = 'transcode';
			} catch (error) {
				log.warn(`${path.basename(file.path)}: ${(error as Error).message}; transcoding instead.`);
				mode = 'transcode';
			}
			if (mode === 'transcode') frames = null;
		}
		const session = createSession(
			user.id,
			file.id,
			title,
			{ file: file.path, info, mode: mode as 'remux' | 'transcode', audioIndex: audio?.index ?? null, quality, burnIndex: burn?.index ?? null, accel: getSetting('hwaccel', 'none') as Accel },
			boundaries(duration, frames),
			duration
		);
		sessionId = session.id;
		url = `/api/hls/${session.id}/index.m3u8`;
	}

	// Pick a subtitle track by preference; forced tracks show for the audio's own language.
	const preferred = languageCode(user.subtitleLanguage);
	const text = subtitles.filter((s) => !s.image);
	const selected = preferred
		? (text.find((s) => s.language === preferred && !s.forced) ?? text.find((s) => s.language === preferred))
		: text.find((s) => s.forced && (!s.language || s.language === audio?.language));

	return {
		mode,
		url,
		sessionId,
		itemId,
		fileId: file.id,
		title,
		subtitle: row.kind === 'episode' ? row.title : String(row.year ?? ''),
		duration: mode === 'direct' ? info.duration : duration,
		position: row.position,
		backHref: `/item/${row.id}`,
		files: files.map((f) => {
			const i = f.info ? (JSON.parse(f.info) as MediaInfo) : null;
			return { id: f.id, label: `${i?.video?.height ?? '?'}p ${path.extname(f.path).slice(1).toUpperCase()} · ${(f.size / 1024 ** 3).toFixed(1)} GB` };
		}),
		audio: audio?.index ?? null,
		audioTracks: info.audio.map((a) => ({ index: a.index, label: [a.language.toUpperCase() || 'Unknown', a.title, `${a.codec} ${a.channels}ch`].filter(Boolean).join(' · ') })),
		subtitles: subtitles.map((s) => ({ id: s.id, label: s.label, language: s.language, image: s.image, url: s.image ? null : `/api/subtitles/${file.id}/${s.id}` })),
		selectedSubtitle: burn?.id ?? selected?.id ?? null,
		quality,
		qualities: QUALITIES.filter((q) => q < info.video!.height),
		autoplay: user.autoplay,
		...(row.kind === 'episode' ? neighbours(user, row) : { previous: null, next: null })
	};
}

export type Playback = Awaited<ReturnType<typeof startPlayback>>;
