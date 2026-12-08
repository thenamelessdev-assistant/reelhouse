import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { all, get, getSetting, run } from '../db.ts';
import { downloadImage, frameGrab, importImage } from '../images.ts';
import { log } from '../log.ts';
import { normalise } from '../parse.ts';
import { nfoEpisode, parseNfo } from './nfo.ts';
import { tmdb } from './tmdb.ts';
import { tvmaze } from './tvmaze.ts';
import type { EpisodeMetadata, Metadata, Provider, ProviderId, SearchResult } from './types.ts';
import { wikipedia } from './wikipedia.ts';

interface Item {
	id: number;
	kind: 'movie' | 'series';
	title: string;
	year: number | null;
	folder: string | null;
	key: string;
	poster: string | null;
	provider: ProviderId | null;
	provider_id: string | null;
	match_status: string;
}

const tmdbKey = () => getSetting('tmdb_key') || process.env.TMDB_API_KEY || '';

export function providerById(id: ProviderId): Provider | null {
	if (id === 'tvmaze') return tvmaze;
	if (id === 'wikipedia') return wikipedia;
	const key = tmdbKey();
	return key ? tmdb(key, getSetting('metadata_language', 'en-US')) : null;
}

const online = () => getSetting('online_metadata', '1') === '1';

export function defaultProvider(kind: 'movie' | 'series'): Provider | null {
	if (!online()) return null;
	return providerById('tmdb') ?? (kind === 'series' ? tvmaze : wikipedia);
}

export function score(result: { title: string; year: number | null }, title: string, year: number | null) {
	const a = normalise(result.title);
	const b = normalise(title);
	let points = a === b ? 100 : a.replace(/ /g, '') === b.replace(/ /g, '') ? 90 : a.startsWith(`${b} `) || b.startsWith(`${a} `) ? 50 : a.includes(b) || b.includes(a) ? 30 : 0;
	if (year && result.year) points += result.year === year ? 40 : Math.abs(result.year - year) === 1 ? 20 : -50;
	return points;
}

export function bestMatch<T extends { title: string; year: number | null; provider: ProviderId }>(results: T[], title: string, year: number | null): T | null {
	let best: T | null = null;
	let bestScore = -Infinity;
	for (const r of results) {
		const s = score(r, title, year);
		if (s > bestScore) [best, bestScore] = [r, s];
	}
	if (best && bestScore >= 50) return best;
	// TMDB matches alternative and original titles, so trust its top hit when the year agrees.
	const top = results[0];
	return top?.provider === 'tmdb' && (!year || (top.year && Math.abs(top.year - year) <= 1)) ? top : null;
}

export async function search(kind: 'movie' | 'series', title: string, year: number | null): Promise<SearchResult[]> {
	const provider = defaultProvider(kind);
	return provider ? provider.search(kind, title, year) : [];
}

const ART = /\.(jpe?g|png|webp)$/i;

/** Finds artwork next to the media, e.g. poster.jpg or "Movie (2000)-fanart.jpg". */
async function localArt(dir: string, names: string[]): Promise<string | null> {
	let entries: string[];
	try {
		entries = await readdir(dir);
	} catch {
		return null;
	}
	for (const name of names) {
		const hit = entries.find((e) => ART.test(e) && e.replace(ART, '').toLowerCase() === name.toLowerCase());
		if (hit) return importImage(path.join(dir, hit));
	}
	return null;
}

const readText = (file: string) => readFile(file, 'utf8').catch(() => null);

const mainFile = (itemId: number) => get<{ path: string; duration: number }>('SELECT path, duration FROM files WHERE item_id = ? ORDER BY size DESC LIMIT 1', itemId);

/** Where artwork and nfo files live: the item's own folder, plus names tied to the video file. */
function sidecars(item: Item) {
	const file = item.kind === 'movie' ? mainFile(item.id)?.path : undefined;
	const base = file ? path.parse(file).name : null;
	const dir = file ? path.dirname(file) : item.folder;
	// A shared folder (several movies side by side) must not donate its generic poster.jpg to all of them.
	const ownFolder = item.kind === 'series' ? !!item.folder : item.folder === dir && item.folder !== null;
	return {
		dir,
		nfo: dir ? [base && `${base}.nfo`, ownFolder && (item.kind === 'movie' ? 'movie.nfo' : 'tvshow.nfo')].filter(Boolean).map((n) => path.join(dir, n as string)) : [],
		poster: [...(base ? [`${base}-poster`, base] : []), ...(ownFolder ? ['poster', 'folder', 'cover'] : [])],
		backdrop: [...(base ? [`${base}-fanart`, `${base}-backdrop`] : []), ...(ownFolder ? ['fanart', 'backdrop', 'background'] : [])]
	};
}

function save(item: Item, m: Metadata, extra: { provider: ProviderId | null; providerId: string | null; status: string; poster: string | null; backdrop: string | null }) {
	run(
		`UPDATE items SET title = ?, sort_title = ?, year = ?, overview = ?, tagline = ?, rating = ?, certification = ?, runtime = ?, premiered = ?,
		 genres = ?, studios = ?, credits = ?, poster = ?, backdrop = ?, provider = ?, provider_id = ?, match_status = ? WHERE id = ?`,
		m.title, normalise(m.title).replace(/^(the|a|an) /, ''), m.year ?? item.year, m.overview ?? null, m.tagline ?? null, m.rating ?? null, m.certification ?? null,
		m.runtime ?? null, m.premiered ?? null, JSON.stringify(m.genres ?? []), JSON.stringify(m.studios ?? []), JSON.stringify(m.credits ?? []),
		extra.poster, extra.backdrop, extra.provider, extra.providerId, extra.status, item.id
	);
}

/**
 * Fills in a movie or series. `chosen` is a manual identification and wins over nfo files.
 * Network errors throw and leave the item pending for the next scan.
 */
export async function refreshItem(itemId: number, chosen?: { provider: ProviderId; id: string }) {
	const item = get<Item>("SELECT * FROM items WHERE id = ? AND kind IN ('movie', 'series')", itemId);
	if (!item) return;
	const side = sidecars(item);
	let nfo: ReturnType<typeof parseNfo> = null;
	for (const file of side.nfo) {
		const xml = await readText(file);
		if (xml && (nfo = parseNfo(xml))) break;
	}
	const localPoster = side.dir ? await localArt(side.dir, side.poster) : null;
	const localBackdrop = side.dir ? await localArt(side.dir, side.backdrop) : null;

	const manual = chosen ?? (item.match_status === 'manual' && item.provider && item.provider_id ? { provider: item.provider, id: item.provider_id } : undefined);
	let provider: Provider | null = manual ? providerById(manual.provider) : null;
	let id: string | null = manual?.id ?? null;
	const disc = /:cd(\d)$/.exec(item.key)?.[1];
	const wanted = disc ? item.title.replace(/ \(CD \d\)$/, '') : item.title;
	let remote: Metadata | null = null;
	let offline: unknown = null;
	try {
		if (!manual && online()) {
			if (nfo?.tmdbId && providerById('tmdb')) {
				provider = providerById('tmdb');
				id = nfo.tmdbId;
			} else if (!nfo) {
				provider = defaultProvider(item.kind);
				const results = provider ? await provider.search(item.kind, wanted, item.year) : [];
				id = bestMatch(results, wanted, item.year)?.id ?? null;
			}
		}
		remote = provider && id ? await provider.details(item.kind, id) : null;
	} catch (error) {
		// Never overwrite metadata we already have; a brand new item still gets its local artwork.
		if (chosen || item.provider || item.poster) throw error;
		offline = error;
	}
	if (chosen && !remote) throw new Error('The selected title could not be loaded.');

	// A manual pick replaces nfo text; otherwise what the user wrote in the nfo wins.
	const local: Partial<Metadata> = {};
	if (nfo && !manual) {
		for (const [k, v] of Object.entries(nfo)) {
			if (v !== null && v !== undefined && !(Array.isArray(v) && !v.length) && !['tmdbId', 'season', 'episode'].includes(k)) Object.assign(local, { [k]: v });
		}
	}
	const merged: Metadata = { title: item.title, year: item.year, ...remote, ...local };
	if (disc && !merged.title.endsWith(`(CD ${disc})`)) merged.title += ` (CD ${disc})`;
	let poster = localPoster ?? (await downloadImage(remote?.posterUrl));
	const backdrop = localBackdrop ?? (await downloadImage(remote?.backdropUrl));
	if (!poster && item.kind === 'movie') {
		const file = mainFile(item.id);
		if (file) poster = await frameGrab(file.path, file.duration);
	}
	save(item, merged, {
		provider: remote ? provider!.id : null,
		providerId: remote ? id : null,
		status: offline ? 'pending' : remote && manual ? 'manual' : remote || nfo ? 'matched' : 'unmatched',
		poster,
		backdrop
	});
	if (offline) throw offline;
	if (item.kind === 'series') {
		run("UPDATE items SET match_status = 'pending' WHERE series_id = ? AND kind IN ('season', 'episode')", item.id);
		await refreshEpisodes(item.id);
	}
}

export async function refreshEpisodes(seriesId: number) {
	const series = get<Item>("SELECT * FROM items WHERE id = ? AND kind = 'series'", seriesId);
	if (!series) return;
	const episodes = all<{ id: number; season_number: number; episode_number: number; title: string }>(
		"SELECT id, season_number, episode_number, title FROM items WHERE series_id = ? AND kind = 'episode' AND match_status = 'pending'",
		seriesId
	);
	const seasons = all<{ id: number; season_number: number; folder: string | null }>("SELECT id, season_number, folder FROM items WHERE series_id = ? AND kind = 'season' AND match_status = 'pending'", seriesId);
	if (!episodes.length && !seasons.length) return;

	const provider = series.provider && online() ? providerById(series.provider) : null;
	const remote = new Map<string, EpisodeMetadata>();
	let posters = new Map<number, string>();
	if (provider && series.provider_id) {
		const wanted = [...new Set(episodes.map((e) => e.season_number))];
		for (const e of await provider.episodes(series.provider_id, wanted)) remote.set(`${e.season}:${e.episode}`, e);
		posters = (await provider.seasonPosters?.(series.provider_id)) ?? posters;
	}

	for (const season of seasons) {
		const nn = String(season.season_number).padStart(2, '0');
		const poster =
			(series.folder ? await localArt(series.folder, [`season${nn}-poster`, ...(season.season_number === 0 ? ['season-specials-poster'] : [])]) : null) ??
			(season.folder ? await localArt(season.folder, ['poster', 'folder', 'cover']) : null) ??
			(await downloadImage(posters.get(season.season_number)));
		run("UPDATE items SET poster = ?, match_status = 'matched' WHERE id = ?", poster, season.id);
	}

	for (const episode of episodes) {
		const file = mainFile(episode.id);
		const parsed = file ? path.parse(file.path) : null;
		const xml = parsed ? await readText(path.join(parsed.dir, `${parsed.name}.nfo`)) : null;
		const local = xml ? nfoEpisode(xml, episode.season_number, episode.episode_number) : null;
		const found = remote.get(`${episode.season_number}:${episode.episode_number}`);
		const m = { ...found, ...Object.fromEntries(Object.entries(local ?? {}).filter(([, v]) => v !== null && v !== undefined)) } as Partial<EpisodeMetadata>;
		let thumb = parsed ? await localArt(parsed.dir, [`${parsed.name}-thumb`, parsed.name]) : null;
		thumb ??= await downloadImage(found?.thumbUrl);
		if (!thumb && file) thumb = await frameGrab(file.path, file.duration);
		run(
			'UPDATE items SET title = ?, overview = ?, premiered = ?, rating = ?, runtime = ?, thumb = ?, match_status = ? WHERE id = ?',
			m.title ?? episode.title, m.overview ?? null, m.premiered ?? null, m.rating ?? null, m.runtime ?? null, thumb, found || local ? 'matched' : 'unmatched', episode.id
		);
	}
}

/** Processes everything the scanner left pending. */
export async function refreshPending(progress: (done: number, total: number) => void) {
	const items = all<{ id: number; match_status: string; title: string }>(
		`SELECT id, match_status, title FROM items i WHERE kind IN ('movie', 'series') AND (match_status = 'pending'
		 OR (kind = 'series' AND EXISTS (SELECT 1 FROM items c WHERE c.series_id = i.id AND c.match_status = 'pending')))`
	);
	let done = 0;
	for (const item of items) {
		progress(done++, items.length);
		try {
			const row = get<{ match_status: string }>('SELECT match_status FROM items WHERE id = ?', item.id);
			if (row?.match_status === 'pending') await refreshItem(item.id);
			else await refreshEpisodes(item.id);
		} catch (error) {
			log.warn(`Metadata for "${item.title}" failed, will retry on the next scan: ${(error as Error).message}`);
		}
	}
}

/** Forces everything to be looked up again. Manual identifications keep their chosen title. */
export function markAllPending() {
	run("UPDATE items SET match_status = 'pending' WHERE match_status != 'manual'");
}
