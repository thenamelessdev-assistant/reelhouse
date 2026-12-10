// Finds subtitles for videos that have none. Downloads live in the config folder: media is never touched.
import { existsSync } from 'node:fs';
import { rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { config, ensureDir } from '../config.ts';
import { all, get, getSetting, run } from '../db.ts';
import { log } from '../log.ts';
import { languageCode, shortLanguage } from '../parse.ts';
import type { MediaInfo } from '../probe.ts';
import { listSubtitles } from '../stream/subtitles.ts';
import { gestdown } from './gestdown.ts';
import { movieHash } from './match.ts';
import { downloadsLeft, opensubtitles } from './opensubtitles.ts';
import { NotReady, ProviderPaused, type Candidate, type SubtitleProvider, type SubtitleProviderId, type Wanted } from './types.ts';

const HOUR = 3_600_000;
const NOT_FOUND_RETRY = 7 * 24 * HOUR; // new releases get subtitles later
const FAILED_RETRY = 6 * HOUR;
const HAVE_RECHECK = 24 * HOUR;
const MAX_BYTES = 5 * 1024 * 1024;
// A file still being copied would be searched by a half-written fingerprint.
const SETTLE = Number(process.env.SUBTITLE_SETTLE_MS ?? 120_000);

export const credentials = () => ({
	apiKey: getSetting('opensubtitles_key') || process.env.OPENSUBTITLES_API_KEY || '',
	username: getSetting('opensubtitles_user'),
	password: getSetting('opensubtitles_password')
});

export const autoEnabled = () => getSetting('subtitles_auto', getSetting('online_metadata', '1')) === '1';

/** "en, hu" -> ["eng", "hun"]; null if something is not a language. */
export function parseLanguages(input: string): string[] | null {
	const codes = input.toLowerCase().split(/[\s,;]+/).filter(Boolean).map(languageCode);
	// Only languages with a two-letter form can be asked for.
	return codes.length && codes.length <= 6 && codes.every((c) => shortLanguage(c) !== c) ? [...new Set(codes)] : null;
}

export const wantedLanguages = () => parseLanguages(getSetting('subtitle_languages')) ?? parseLanguages(getSetting('metadata_language', 'en-US').split('-')[0]) ?? ['eng'];

const paused = new Map<SubtitleProviderId, ProviderPaused>();

function providers(): SubtitleProvider[] {
	const c = credentials();
	return c.apiKey ? [opensubtitles(c), gestdown] : [gestdown];
}

const available = () => providers().filter((p) => (paused.get(p.id)?.until ?? 0) <= Date.now());

export const providerStatus = () => ({
	problem: [...paused.values()].find((p) => p.until > Date.now())?.message ?? '',
	left: credentials().apiKey ? downloadsLeft : null,
	downloaded: get<{ n: number }>('SELECT COUNT(*) AS n FROM downloaded_subtitles')!.n
});

/** After a settings change: forget pauses and what was searched for in vain. Removals stay. */
export function resetSearches() {
	paused.clear();
	run('DELETE FROM subtitle_searches');
}

interface Video {
	file_id: number;
	path: string;
	size: number;
	mtime: number;
	info: string;
	kind: 'movie' | 'episode';
	key: string;
	title: string;
	year: number | null;
	provider: string | null;
	provider_id: string | null;
	season_number: number | null;
	episode_number: number | null;
	episode_end: number | null;
}

// Episodes are searched by their series.
const VIDEOS = `SELECT f.id AS file_id, f.path, f.size, f.mtime, f.info, i.kind, i.key, COALESCE(s.title, i.title) AS title, COALESCE(s.year, i.year) AS year,
	COALESCE(s.provider, i.provider) AS provider, COALESCE(s.provider_id, i.provider_id) AS provider_id, i.season_number, i.episode_number, i.episode_end
	FROM files f JOIN items i ON i.id = f.item_id LEFT JOIN items s ON s.id = i.series_id WHERE f.info IS NOT NULL AND i.kind IN ('movie', 'episode')`;

async function describeVideo(v: Video): Promise<Wanted> {
	return {
		kind: v.kind,
		// Discs of a split film are titled "Name (CD 1)".
		title: v.title.replace(/ \(CD \d\)$/, ''),
		year: v.year,
		season: v.season_number,
		episode: v.episode_number,
		tmdbId: v.provider === 'tmdb' ? v.provider_id : null,
		fileName: path.basename(v.path),
		exactOnly: v.episode_end !== null || /:cd\d$/.test(v.key),
		hash: await movieHash(v.path)
	};
}

/** Languages a video has no subtitle for. Untagged files count: they are usually the right one. */
export async function missingLanguages(video: string, fileId: number, info: MediaInfo, languages: string[]) {
	const have = (await listSubtitles(video, info, fileId)).filter((s) => !s.forced);
	if (have.some((s) => !s.language || s.language === 'und')) return [];
	return languages.filter((l) => !have.some((s) => s.language === l));
}

/** False if the video was replaced or removed since it was described. */
async function unchanged(v: Video) {
	const now = await stat(v.path).catch(() => null);
	const row = get<{ size: number; mtime: number }>('SELECT size, mtime FROM files WHERE id = ?', v.file_id);
	return !!now && !!row && now.size === v.size && Math.floor(now.mtimeMs) === v.mtime && row.size === v.size && row.mtime === v.mtime;
}

const downloading = new Map<string, Promise<void>>();

class BadDownload extends Error {}

async function download(provider: SubtitleProvider, id: string, file: string) {
	const data = await provider.download(id);
	const text = data.subarray(0, MAX_BYTES).toString(data[0] === 0xff || data[0] === 0xfe ? 'utf16le' : 'latin1');
	if (data.length > MAX_BYTES || !text.includes('-->')) {
		run('INSERT OR IGNORE INTO subtitle_rejected (provider, id) VALUES (?, ?)', provider.id, id);
		throw new BadDownload('The download is not a subtitle file');
	}
	await writeFile(`${file}.part`, data);
	await rename(`${file}.part`, file);
}

async function save(video: Video, wanted: Wanted, language: string, candidate: Candidate, provider: SubtitleProvider) {
	const dir = ensureDir(path.join(config.configDir, 'subtitles'));
	// Named by content, so a renamed or moved video reuses it without spending quota again.
	const name = `${wanted.hash}.${shortLanguage(language)}.${provider.id}-${candidate.id.replace(/[^\w-]/g, '')}.srt`;
	const file = path.join(dir, name);
	if (!existsSync(file)) {
		// A click during the background run must not cost a second download.
		let job = downloading.get(file);
		if (!job) {
			job = download(provider, candidate.id, file).finally(() => downloading.delete(file));
			downloading.set(file, job);
		}
		await job;
	}
	if (!(await unchanged(video))) throw new NotReady('The video changed while its subtitle was downloading');
	run(
		'INSERT OR REPLACE INTO downloaded_subtitles (file_id, name, language, hearing_impaired) VALUES (?, ?, ?, ?)',
		video.file_id, name, language, candidate.hearingImpaired ? 1 : 0
	);
}

const rejected = (c: Candidate) => !!get('SELECT 1 FROM subtitle_rejected WHERE provider = ? AND id = ?', c.provider, c.id);

interface Outcome {
	/** found; none exists; try again soon; or not asked everyone */
	result: 'found' | 'none' | 'failed' | 'incomplete';
	/** A service could not be reached or answered with an error. */
	outage: boolean;
}

/** One subtitle for one video. */
async function fetchOne(video: Video, wanted: Wanted, language: string): Promise<Outcome> {
	let failed = false;
	let outage = false;
	// Someone skipped because of a quota might still have it.
	let skipped = providers().some((p) => !available().some((a) => a.id === p.id));
	for (const provider of available()) {
		let searched = false;
		try {
			const best = (await provider.search(wanted, language)).find((c) => !rejected(c));
			searched = true;
			if (!best) continue;
			await save(video, wanted, language, best, provider);
			log.info(`Subtitles: ${shortLanguage(language)} for ${wanted.fileName} from ${provider.id}.`);
			return { result: 'found', outage: false };
		} catch (error) {
			if (error instanceof ProviderPaused) {
				paused.set(provider.id, error);
				skipped = true;
				log.warn(`Subtitles: ${error.message}.`);
			} else if (error instanceof NotReady) skipped = true;
			else {
				failed = true;
				// A broken file is that entry's fault; anything else may be the network.
				outage ||= !searched || !(error instanceof BadDownload);
				log.warn(`Subtitles for ${wanted.fileName} (${provider.id}): ${(error as Error).message}`);
			}
		}
	}
	return { result: failed ? 'failed' : skipped ? 'incomplete' : 'none', outage };
}

const delay = Number(process.env.SUBTITLE_DELAY_MS ?? 1500);

const postpone = (fileId: number, language: string, wait: number) =>
	run('INSERT OR REPLACE INTO subtitle_searches (file_id, language, retry_at) VALUES (?, ?, ?)', fileId, language, Date.now() + wait);

/** Returns whether some files were too new to look at. */
async function sweep(): Promise<boolean> {
	const languages = wantedLanguages();
	// Newest first, so what was just added gets the daily quota.
	const videos = all<Video>(`${VIDEOS} ORDER BY i.added_at DESC, f.id DESC`);
	let outages = 0;
	let fresh = false;
	for (const [index, video] of videos.entries()) {
		if (!autoEnabled()) break;
		const usable = available();
		if (!usable.length) break;
		if (index % 200 === 199) await sleep(0);
		// Without a usable provider for this kind there is nothing to try.
		if (video.kind === 'movie' && !usable.some((p) => p.id === 'opensubtitles')) continue;
		// Decided from the database first, so a large library is not re-read from disk every hour.
		const open = languages.filter(
			(l) =>
				!get('SELECT 1 FROM subtitle_searches WHERE file_id = ? AND language = ? AND retry_at > ?', video.file_id, l, Date.now()) &&
				!get('SELECT 1 FROM downloaded_subtitles WHERE file_id = ? AND language = ?', video.file_id, l)
		);
		if (!open.length) continue;
		if (Date.now() - video.mtime < SETTLE) {
			fresh = true;
			continue;
		}
		try {
			const missing = await missingLanguages(video.path, video.file_id, JSON.parse(video.info), open);
			for (const language of open) if (!missing.includes(language)) postpone(video.file_id, language, HAVE_RECHECK);
			if (!missing.length) continue;
			const wanted = await describeVideo(video);
			for (const language of missing) {
				if (get('SELECT 1 FROM subtitle_dismissed WHERE hash = ? AND language = ?', wanted.hash, language)) {
					postpone(video.file_id, language, NOT_FOUND_RETRY);
					continue;
				}
				const { result, outage } = await fetchOne(video, wanted, language);
				if (result === 'none') postpone(video.file_id, language, NOT_FOUND_RETRY);
				if (result === 'failed') postpone(video.file_id, language, FAILED_RETRY);
				outages = outage ? outages + 1 : 0;
				await sleep(delay);
			}
		} catch (error) {
			// This file's own problem (unreadable, deleted mid-run): set it aside and carry on.
			for (const language of open) if (get('SELECT 1 FROM files WHERE id = ?', video.file_id)) postpone(video.file_id, language, FAILED_RETRY);
			log.warn(`Subtitles for ${path.basename(video.path)}: ${(error as Error).message}`);
		}
		// Offline or a provider outage: stop and let a later run try again.
		if (outages >= 5) break;
	}
	return fresh;
}

let running: Promise<void> | null = null;
let again = false;

export function fetchMissingSubtitles(): Promise<void> {
	if (!autoEnabled()) return Promise.resolve();
	if (running) again = true;
	running ??= (async () => {
		let fresh = false;
		do {
			again = false;
			fresh = await sweep();
		} while (again);
		// Come back for files that were still settling.
		if (fresh) setTimeout(() => void fetchMissingSubtitles(), SETTLE + 5000).unref();
	})()
		.catch((error) => log.error(`Subtitle fetching failed: ${(error as Error).message}`))
		.finally(() => (running = null));
	return running;
}

export function startSubtitleFetching() {
	// Picks up quota resets, retries and subtitles released since the last attempt.
	setInterval(() => getSetting('setup_done') === '1' && void fetchMissingSubtitles(), 3_600_000).unref();
}

// Manual search from a title's page.

const videoFor = (fileId: number) => get<Video>(`${VIDEOS} AND f.id = ?`, fileId);

export async function searchSubtitles(fileId: number, language: string) {
	const video = videoFor(fileId);
	if (!video) throw new Error('That video is not available.');
	const wanted = await describeVideo(video);
	const results: Candidate[] = [];
	let failure = '';
	for (const provider of providers()) {
		try {
			results.push(...(await provider.search(wanted, language)).slice(0, 10));
		} catch (error) {
			failure = (error as Error).message;
		}
	}
	if (!results.length && failure) throw new Error(failure);
	return results;
}

export async function downloadSubtitle(fileId: number, language: string, providerId: string, id: string) {
	const video = videoFor(fileId);
	const provider = providers().find((p) => p.id === providerId);
	if (!video || !provider) throw new Error('That subtitle is not available.');
	const wanted = await describeVideo(video);
	const found = (await provider.search(wanted, language)).find((c) => c.id === id);
	if (!found) throw new Error('That subtitle is no longer listed.');
	await save(video, wanted, language, found, provider);
	run('DELETE FROM subtitle_dismissed WHERE hash = ? AND language = ?', wanted.hash, language);
}

export const downloadedFor = (fileId: number) =>
	all<{ id: number; name: string; language: string }>('SELECT id, name, language FROM downloaded_subtitles WHERE file_id = ? ORDER BY language, id', fileId);

export function removeSubtitle(id: number) {
	const row = get<{ name: string; language: string }>('SELECT name, language FROM downloaded_subtitles WHERE id = ?', id);
	if (!row) return;
	run('DELETE FROM downloaded_subtitles WHERE id = ?', id);
	// Otherwise the next run would fetch the same one straight back. The name starts with the video's hash.
	run('INSERT OR IGNORE INTO subtitle_dismissed (hash, language) VALUES (?, ?)', row.name.split('.')[0], row.language);
}
