// Finds subtitles for videos that have none. Downloads live in the config folder: media is never touched.
import { existsSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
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
import { ProviderPaused, type Candidate, type SubtitleProvider, type SubtitleProviderId, type Wanted } from './types.ts';

const RETRY_AFTER = 7 * 86_400_000; // new releases get subtitles later
const MAX_BYTES = 5 * 1024 * 1024;

export const credentials = () => ({
	apiKey: getSetting('opensubtitles_key') || process.env.OPENSUBTITLES_API_KEY || '',
	username: getSetting('opensubtitles_user'),
	password: getSetting('opensubtitles_password')
});

export const autoEnabled = () => getSetting('subtitles_auto', getSetting('online_metadata', '1')) === '1';

/** "en, hu" -> ["eng", "hun"]; null if something is not a language. */
export function parseLanguages(input: string): string[] | null {
	const codes = input.toLowerCase().split(/[\s,;]+/).filter(Boolean).map(languageCode);
	return codes.length && codes.length <= 6 && codes.every((c) => /^[a-z]{3}$/.test(c)) ? [...new Set(codes)] : null;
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

/** After a settings change: forget pauses and what was searched for in vain. */
export function resetSearches() {
	paused.clear();
	run('DELETE FROM subtitle_searches');
}

interface Video {
	file_id: number;
	path: string;
	info: string;
	kind: 'movie' | 'episode';
	title: string;
	year: number | null;
	provider: string | null;
	provider_id: string | null;
	season_number: number | null;
	episode_number: number | null;
}

// Episodes are searched by their series.
const VIDEOS = `SELECT f.id AS file_id, f.path, f.info, i.kind, COALESCE(s.title, i.title) AS title, COALESCE(s.year, i.year) AS year,
	COALESCE(s.provider, i.provider) AS provider, COALESCE(s.provider_id, i.provider_id) AS provider_id, i.season_number, i.episode_number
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
		hash: await movieHash(v.path)
	};
}

/** Languages a video has no subtitle for. Untagged files count: they are usually the right one. */
export async function missingLanguages(video: string, fileId: number, info: MediaInfo, languages: string[]) {
	const have = (await listSubtitles(video, info, fileId)).filter((s) => !s.forced);
	if (have.some((s) => !s.language || s.language === 'und')) return [];
	return languages.filter((l) => !have.some((s) => s.language === l));
}

async function save(fileId: number, wanted: Wanted, language: string, candidate: Candidate, provider: SubtitleProvider) {
	const dir = ensureDir(path.join(config.configDir, 'subtitles'));
	// Named by content, so a renamed or moved video reuses it without spending quota again.
	const name = `${wanted.hash}.${shortLanguage(language)}.${provider.id}-${candidate.id.replace(/[^\w-]/g, '')}.srt`;
	const file = path.join(dir, name);
	if (!existsSync(file)) {
		const data = await provider.download(candidate.id);
		const text = data.subarray(0, MAX_BYTES).toString(data[0] === 0xff || data[0] === 0xfe ? 'utf16le' : 'latin1');
		if (data.length > MAX_BYTES || !text.includes('-->')) throw new Error('The download is not a subtitle file');
		await writeFile(`${file}.part`, data);
		await rename(`${file}.part`, file);
	}
	run(
		'INSERT OR REPLACE INTO downloaded_subtitles (file_id, name, language, hearing_impaired) VALUES (?, ?, ?, ?)',
		fileId, name, language, candidate.hearingImpaired ? 1 : 0
	);
}

/** One subtitle for one video. Returns whether one was found; throws if the search could not be completed. */
async function fetchOne(video: Video, wanted: Wanted, language: string): Promise<boolean> {
	let failure: unknown = null;
	for (const provider of available()) {
		try {
			const [best] = await provider.search(wanted, language);
			if (!best) continue;
			await save(video.file_id, wanted, language, best, provider);
			log.info(`Subtitles: ${shortLanguage(language)} for ${wanted.fileName} from ${provider.id}.`);
			return true;
		} catch (error) {
			if (error instanceof ProviderPaused) {
				paused.set(provider.id, error);
				log.warn(`Subtitles: ${error.message}.`);
			}
			failure = error;
		}
	}
	// A provider that was skipped might still have it, so do not give up on this file yet.
	if (providers().some((p) => (paused.get(p.id)?.until ?? 0) > Date.now())) failure ??= new Error('A provider is paused');
	if (failure) throw failure;
	return false;
}

const delay = Number(process.env.SUBTITLE_DELAY_MS ?? 1500);

async function sweep() {
	const languages = wantedLanguages();
	// Newest first, so what was just added gets the daily quota.
	const videos = all<Video>(`${VIDEOS} ORDER BY i.added_at DESC, f.id DESC`);
	let failures = 0;
	for (const video of videos) {
		if (!autoEnabled()) return;
		// Without a usable provider for this kind there is nothing to try.
		const usable = available();
		if (!usable.length) return;
		if (video.kind === 'movie' && !usable.some((p) => p.id === 'opensubtitles')) continue;
		try {
			const missing = await missingLanguages(video.path, video.file_id, JSON.parse(video.info), languages);
			const due = missing.filter((l) => !get('SELECT 1 FROM subtitle_searches WHERE file_id = ? AND language = ? AND searched_at > ?', video.file_id, l, Date.now() - RETRY_AFTER));
			if (!due.length) continue;
			const wanted = await describeVideo(video);
			for (const language of due) {
				if (!(await fetchOne(video, wanted, language))) run('INSERT OR REPLACE INTO subtitle_searches (file_id, language, searched_at) VALUES (?, ?, ?)', video.file_id, language, Date.now());
				await sleep(delay);
			}
			failures = 0;
		} catch (error) {
			if (!(error instanceof ProviderPaused)) log.warn(`Subtitles for ${path.basename(video.path)}: ${(error as Error).message}`);
			// Offline or a provider outage: stop and let the next run try again.
			if (++failures >= 5) return;
			await sleep(delay);
		}
	}
}

let running: Promise<void> | null = null;
let again = false;

export function fetchMissingSubtitles(): Promise<void> {
	if (!autoEnabled()) return Promise.resolve();
	if (running) again = true;
	running ??= (async () => {
		do {
			again = false;
			await sweep();
		} while (again);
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
	await save(fileId, wanted, language, found, provider);
}

export const downloadedFor = (fileId: number) =>
	all<{ id: number; name: string; language: string }>('SELECT id, name, language FROM downloaded_subtitles WHERE file_id = ? ORDER BY language, id', fileId);

export function removeSubtitle(id: number) {
	const row = get<{ file_id: number; language: string }>('SELECT file_id, language FROM downloaded_subtitles WHERE id = ?', id);
	if (!row) return;
	run('DELETE FROM downloaded_subtitles WHERE id = ?', id);
	// Otherwise the next run would fetch the same one straight back.
	run('INSERT OR REPLACE INTO subtitle_searches (file_id, language, searched_at) VALUES (?, ?, ?)', row.file_id, row.language, Number.MAX_SAFE_INTEGER);
}
