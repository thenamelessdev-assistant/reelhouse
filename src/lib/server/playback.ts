import path from 'node:path';
import type { User } from './auth.ts';
import { episodeCode, getRow, itemFiles, neighbours } from './library.ts';
import { languageCode } from './parse.ts';
import type { MediaInfo } from './probe.ts';
import { unplayable, type Capabilities } from './stream/decide.ts';
import { listSubtitles } from './stream/subtitles.ts';

export class PlaybackError extends Error {}

export interface PlayRequest {
	caps: Capabilities;
	fileId?: number | null;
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
	const problem = unplayable(file.path, info, caps);
	if (problem) throw new PlaybackError(problem);
	const audio = info.audio[0] ?? null;
	// Bitmap subtitles cannot be shown without burning them in, which needs a transcode.
	const subtitles = (await listSubtitles(file.path, info, file.id)).filter((s) => !s.image);

	const title = row.kind === 'episode' ? `${row.series_title} · ${episodeCode(row)}` : row.title;

	// Pick a subtitle track by preference; forced tracks show for the audio's own language.
	const preferred = languageCode(user.subtitleLanguage);
	const selected = preferred
		? (subtitles.find((s) => s.language === preferred && !s.forced) ?? subtitles.find((s) => s.language === preferred))
		: subtitles.find((s) => s.forced && (!s.language || s.language === audio?.language));

	return {
		url: `/api/stream/${file.id}`,
		itemId,
		fileId: file.id,
		title,
		subtitle: row.kind === 'episode' ? row.title : String(row.year ?? ''),
		duration: info.duration,
		position: row.position,
		backHref: `/item/${row.id}`,
		files: files.map((f) => {
			const i = f.info ? (JSON.parse(f.info) as MediaInfo) : null;
			return { id: f.id, label: `${i?.video?.height ?? '?'}p ${path.extname(f.path).slice(1).toUpperCase()} · ${(f.size / 1024 ** 3).toFixed(1)} GB` };
		}),
		subtitles: subtitles.map((s) => ({ id: s.id, label: s.label, language: s.language, url: `/api/subtitles/${file.id}/${s.id}` })),
		selectedSubtitle: selected?.id ?? null,
		autoplay: user.autoplay,
		...(row.kind === 'episode' ? neighbours(user, row) : { previous: null, next: null })
	};
}

export type Playback = Awaited<ReturnType<typeof startPlayback>>;
