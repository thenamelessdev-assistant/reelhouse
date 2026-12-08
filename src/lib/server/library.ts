// Read side of the library. Every query takes the user so library restrictions cannot be forgotten.
import type { Card } from '../types.ts';
import type { User } from './auth.ts';
import { all, get, run, transaction } from './db.ts';
import type { Credit } from './metadata/types.ts';

export interface ItemRow {
	id: number;
	library_id: number;
	kind: Card['kind'];
	parent_id: number | null;
	series_id: number | null;
	title: string;
	year: number | null;
	season_number: number | null;
	episode_number: number | null;
	episode_end: number | null;
	overview: string | null;
	tagline: string | null;
	rating: number | null;
	certification: string | null;
	runtime: number | null;
	premiered: string | null;
	genres: string;
	studios: string;
	credits: string;
	poster: string | null;
	backdrop: string | null;
	thumb: string | null;
	provider: string | null;
	provider_id: string | null;
	match_status: string;
	added_at: number;
}

type Row = ItemRow & {
	watched: number;
	position: number;
	favorite: number;
	duration: number | null;
	unwatched: number;
	series_title: string | null;
	series_poster: string | null;
	series_backdrop: string | null;
};

/** SQL condition limiting an items alias to what the user may see. */
export function allowed(user: User, alias = 'i'): string {
	if (!user.libraryIds) return '1';
	const ids = user.libraryIds.map(Number).filter(Number.isInteger);
	return ids.length ? `${alias}.library_id IN (${ids.join(',')})` : '0';
}

export const canSeeLibrary = (user: User, libraryId: number) => !user.libraryIds || user.libraryIds.includes(libraryId);

const select = (user: User) => `
	SELECT i.*, COALESCE(u.watched, 0) AS watched, COALESCE(u.position, 0) AS position, COALESCE(u.favorite, 0) AS favorite,
		(SELECT MAX(duration) FROM files f WHERE f.item_id = i.id) AS duration,
		CASE WHEN i.kind IN ('series', 'season') THEN
			(SELECT COUNT(*) FROM items e LEFT JOIN userdata eu ON eu.item_id = e.id AND eu.user_id = ${Number(user.id)}
			 WHERE e.kind = 'episode' AND (e.series_id = i.id OR e.parent_id = i.id) AND COALESCE(eu.watched, 0) = 0)
		ELSE 0 END AS unwatched,
		s.title AS series_title, s.poster AS series_poster, s.backdrop AS series_backdrop
	FROM items i
	LEFT JOIN userdata u ON u.item_id = i.id AND u.user_id = ${Number(user.id)}
	LEFT JOIN items s ON s.id = i.series_id`;

export const imageUrl = (name: string | null) => (name ? `/images/${name}` : null);

export function episodeCode(e: Pick<ItemRow, 'season_number' | 'episode_number' | 'episode_end'>) {
	const pad = (n: number | null) => String(n ?? 0).padStart(2, '0');
	return `S${pad(e.season_number)}E${pad(e.episode_number)}${e.episode_end ? `-E${pad(e.episode_end)}` : ''}`;
}

/** `wide` cards use landscape stills (continue watching, episode rows). */
function card(r: Row, wide = false): Card {
	const episode = r.kind === 'episode';
	const watched = r.kind === 'series' || r.kind === 'season' ? r.unwatched === 0 : !!r.watched;
	return {
		id: r.id,
		kind: r.kind,
		title: episode ? (r.series_title ?? r.title) : r.title,
		subtitle: episode ? `${episodeCode(r)} · ${r.title}` : r.kind === 'season' ? `${r.unwatched} unwatched` : String(r.year ?? ''),
		image: imageUrl(wide ? (episode ? (r.thumb ?? r.series_backdrop) : (r.backdrop ?? r.poster)) : episode ? r.series_poster : (r.poster ?? r.series_poster)),
		backdrop: imageUrl(r.backdrop ?? r.series_backdrop),
		watched,
		progress: r.position && r.duration ? Math.min(1, r.position / r.duration) : 0,
		unwatched: r.unwatched
	};
}

export function continueWatching(user: User): Card[] {
	return all<Row>(`${select(user)} WHERE ${allowed(user)} AND i.kind IN ('movie', 'episode') AND u.position > 0 ORDER BY u.last_played_at DESC LIMIT 20`).map((r) => card(r, true));
}

/** The episode after the furthest watched one, for every series the user has started. */
export function nextUp(user: User): Card[] {
	const started = all<{ series_id: number; last: number }>(
		`SELECT i.series_id, MAX(u.last_played_at) AS last FROM userdata u JOIN items i ON i.id = u.item_id
		 WHERE u.user_id = ? AND i.kind = 'episode' AND u.watched = 1 AND u.last_played_at IS NOT NULL AND ${allowed(user)}
		 GROUP BY i.series_id ORDER BY last DESC LIMIT 20`,
		user.id
	);
	return started.flatMap(({ series_id }) => {
		// Something already half watched in this series belongs to "continue watching" instead.
		if (get('SELECT 1 FROM userdata u JOIN items i ON i.id = u.item_id WHERE u.user_id = ? AND i.series_id = ? AND u.position > 0', user.id, series_id)) return [];
		const next = get<Row>(
			`${select(user)} WHERE i.series_id = ? AND i.kind = 'episode' AND i.season_number > 0 AND COALESCE(u.watched, 0) = 0
			 AND (i.season_number, i.episode_number) > (
				SELECT w.season_number, w.episode_number FROM items w JOIN userdata wu ON wu.item_id = w.id AND wu.user_id = ?
				WHERE w.series_id = ? AND w.kind = 'episode' AND wu.watched = 1 ORDER BY w.season_number DESC, w.episode_number DESC LIMIT 1)
			 ORDER BY i.season_number, i.episode_number LIMIT 1`,
			series_id, user.id, series_id
		);
		return next ? [card(next, true)] : [];
	});
}

export function latest(user: User, libraryId: number, kind: 'movies' | 'shows'): Card[] {
	const rows =
		kind === 'movies'
			? all<Row>(`${select(user)} WHERE ${allowed(user)} AND i.library_id = ? AND i.kind = 'movie' ORDER BY i.added_at DESC, i.id DESC LIMIT 20`, libraryId)
			: // A series counts as new when it gets a new episode.
				all<Row>(
					`${select(user)} WHERE ${allowed(user)} AND i.library_id = ? AND i.kind = 'series'
					 ORDER BY (SELECT MAX(added_at) FROM items e WHERE e.series_id = i.id) DESC, i.id DESC LIMIT 20`,
					libraryId
				);
	return rows.map((r) => card(r));
}

export function favorites(user: User): Card[] {
	return all<Row>(`${select(user)} WHERE ${allowed(user)} AND u.favorite = 1 ORDER BY i.sort_title`).map((r) => card(r));
}

/** A random well-presented title for the home page banner. */
export function featured(user: User) {
	const r = get<Row>(`${select(user)} WHERE ${allowed(user)} AND i.kind IN ('movie', 'series') AND i.backdrop IS NOT NULL ORDER BY (COALESCE(u.watched, 0)), RANDOM() LIMIT 1`);
	return r ? { id: r.id, kind: r.kind, title: r.title, year: r.year, overview: r.overview, backdrop: imageUrl(r.backdrop) } : null;
}

export const SORTS = {
	title: 'i.sort_title ASC',
	added: 'i.added_at DESC, i.id DESC',
	year: 'i.year DESC, i.sort_title ASC',
	rating: 'i.rating DESC, i.sort_title ASC'
} as const;

export const PAGE_SIZE = 60;

export function browse(user: User, libraryId: number, options: { sort: keyof typeof SORTS; genre: string; filter: string; page: number }) {
	const where = [`${allowed(user)}`, 'i.library_id = ?', "i.kind IN ('movie', 'series')"];
	const params: (string | number)[] = [libraryId];
	if (options.genre) {
		where.push('EXISTS (SELECT 1 FROM json_each(i.genres) WHERE value = ?)');
		params.push(options.genre);
	}
	if (options.filter === 'favorites') where.push('u.favorite = 1');
	if (options.filter === 'unwatched' || options.filter === 'watched') {
		const unwatched = `CASE WHEN i.kind = 'movie' THEN COALESCE(u.watched, 0) = 0 ELSE EXISTS (
			SELECT 1 FROM items e LEFT JOIN userdata eu ON eu.item_id = e.id AND eu.user_id = ${Number(user.id)} WHERE e.series_id = i.id AND e.kind = 'episode' AND COALESCE(eu.watched, 0) = 0) END`;
		where.push(options.filter === 'unwatched' ? `(${unwatched})` : `NOT (${unwatched})`);
	}
	const condition = where.join(' AND ');
	const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM items i LEFT JOIN userdata u ON u.item_id = i.id AND u.user_id = ${Number(user.id)} WHERE ${condition}`, ...params)!.n;
	const rows = all<Row>(`${select(user)} WHERE ${condition} ORDER BY ${SORTS[options.sort]} LIMIT ${PAGE_SIZE} OFFSET ?`, ...params, (options.page - 1) * PAGE_SIZE);
	return { total, items: rows.map((r) => card(r)) };
}

export const genres = (user: User, libraryId: number) =>
	all<{ value: string }>(`SELECT DISTINCT g.value FROM items i, json_each(i.genres) g WHERE ${allowed(user)} AND i.library_id = ? ORDER BY g.value`, libraryId).map((g) => g.value);

export function searchLibrary(user: User, query: string): Card[] {
	const like = `%${query.replace(/[\\%_]/g, '\\$&')}%`;
	return all<Row>(
		`${select(user)} WHERE ${allowed(user)} AND i.kind IN ('movie', 'series', 'episode')
		 AND (i.title LIKE ? ESCAPE '\\' OR (i.kind != 'episode' AND i.credits LIKE ? ESCAPE '\\'))
		 ORDER BY (i.kind = 'episode'), (i.title LIKE ? ESCAPE '\\') DESC, i.sort_title LIMIT 80`,
		like, like, like
	).map((r) => card(r));
}

export function getRow(user: User, id: number) {
	return get<Row>(`${select(user)} WHERE ${allowed(user)} AND i.id = ?`, id);
}

export const children = (user: User, parentId: number, wide = false) =>
	all<Row>(`${select(user)} WHERE ${allowed(user)} AND i.parent_id = ? ORDER BY i.season_number = 0, i.season_number, i.episode_number`, parentId).map((r) => ({
		...card(r, wide),
		title: r.title,
		number: r.kind === 'episode' ? episodeCode(r) : null,
		overview: r.overview,
		runtime: r.duration ? Math.round(r.duration / 60) : r.runtime
	}));

/** The episode a "Play" button on a series or season should start. */
export function episodeToPlay(user: User, itemId: number): { id: number; code: string; resume: boolean } | null {
	const base = `${select(user)} WHERE i.kind = 'episode' AND (i.series_id = ? OR i.parent_id = ?) AND ${allowed(user)}`;
	const order = 'ORDER BY i.season_number = 0, i.season_number, i.episode_number LIMIT 1';
	const row =
		get<Row>(`${base} AND u.position > 0 ORDER BY u.last_played_at DESC LIMIT 1`, itemId, itemId) ??
		get<Row>(`${base} AND COALESCE(u.watched, 0) = 0 ${order}`, itemId, itemId) ??
		get<Row>(`${base} ${order}`, itemId, itemId);
	return row ? { id: row.id, code: episodeCode(row), resume: row.position > 0 } : null;
}

export function neighbours(user: User, episode: ItemRow) {
	const find = (op: '>' | '<', direction: 'ASC' | 'DESC') =>
		get<ItemRow>(
			`SELECT i.* FROM items i WHERE ${allowed(user)} AND i.series_id = ? AND i.kind = 'episode' AND (i.season_number > 0) = ?
			 AND (i.season_number, i.episode_number) ${op} (?, ?) ORDER BY i.season_number ${direction}, i.episode_number ${direction} LIMIT 1`,
			episode.series_id, episode.season_number! > 0 ? 1 : 0, episode.season_number, episode.episode_number
		);
	const brief = (e: ItemRow | undefined) => (e ? { id: e.id, title: `${episodeCode(e)} · ${e.title}` } : null);
	return { previous: brief(find('<', 'DESC')), next: brief(find('>', 'ASC')) };
}

export function details(user: User, id: number) {
	const r = getRow(user, id);
	if (!r) return null;
	const credits = JSON.parse(r.credits) as Credit[];
	return {
		id: r.id,
		libraryId: r.library_id,
		kind: r.kind,
		title: r.title,
		year: r.year,
		overview: r.overview,
		tagline: r.tagline,
		rating: r.rating,
		certification: r.certification,
		runtime: r.duration ? Math.round(r.duration / 60) : r.runtime,
		premiered: r.premiered,
		genres: JSON.parse(r.genres) as string[],
		studios: JSON.parse(r.studios) as string[],
		credits,
		poster: imageUrl(r.poster ?? r.series_poster),
		thumb: imageUrl(r.thumb),
		backdrop: imageUrl(r.backdrop ?? r.series_backdrop),
		watched: r.kind === 'series' || r.kind === 'season' ? r.unwatched === 0 : !!r.watched,
		favorite: !!r.favorite,
		position: r.position,
		duration: r.duration ?? 0,
		code: r.kind === 'episode' ? episodeCode(r) : null,
		seriesId: r.series_id,
		seriesTitle: r.series_title,
		seasonId: r.kind === 'episode' ? r.parent_id : null,
		seasonNumber: r.season_number,
		matchStatus: r.match_status,
		provider: r.provider
	};
}

// Series and seasons are marked by marking their episodes.
const playableIds = (user: User, id: number) =>
	all<{ id: number }>(`SELECT i.id FROM items i WHERE ${allowed(user)} AND i.kind IN ('movie', 'episode') AND (i.id = ? OR i.series_id = ? OR i.parent_id = ?)`, id, id, id).map((r) => r.id);

export function setWatched(user: User, id: number, watched: boolean) {
	transaction(() => {
		for (const itemId of playableIds(user, id)) {
			run(
				`INSERT INTO userdata (user_id, item_id, watched, position, last_played_at) VALUES (?, ?, ?, 0, ?)
				 ON CONFLICT(user_id, item_id) DO UPDATE SET watched = excluded.watched, position = 0, last_played_at = excluded.last_played_at`,
				user.id, itemId, watched ? 1 : 0, watched ? Date.now() : null
			);
		}
	});
}

export function setFavorite(user: User, id: number, favorite: boolean) {
	if (!getRow(user, id)) return;
	run('INSERT INTO userdata (user_id, item_id, favorite) VALUES (?, ?, ?) ON CONFLICT(user_id, item_id) DO UPDATE SET favorite = excluded.favorite', user.id, id, favorite ? 1 : 0);
}

/** Where a playback report leaves the resume point: near the start is ignored, near the end is "watched". */
export function resumeState(position: number, duration: number) {
	if (duration > 0 && position / duration >= 0.92) return { position: 0, watched: true };
	if (position < Math.min(30, duration * 0.05)) return { position: 0, watched: false };
	return { position, watched: false };
}

export function saveProgress(user: User, itemId: number, position: number) {
	const row = getRow(user, itemId);
	if (!row || !row.duration || !Number.isFinite(position) || position < 0) return;
	const state = resumeState(position, row.duration);
	run(
		`INSERT INTO userdata (user_id, item_id, position, watched, last_played_at) VALUES (?, ?, ?, ?, ?)
		 ON CONFLICT(user_id, item_id) DO UPDATE SET position = excluded.position, watched = MAX(userdata.watched, excluded.watched), last_played_at = excluded.last_played_at`,
		user.id, itemId, state.position, state.watched ? 1 : 0, Date.now()
	);
}

export interface FileRow {
	id: number;
	item_id: number;
	path: string;
	size: number;
	duration: number;
	info: string | null;
}

export const itemFiles = (user: User, itemId: number) =>
	all<FileRow>(`SELECT f.* FROM files f JOIN items i ON i.id = f.item_id WHERE ${allowed(user)} AND f.item_id = ? ORDER BY f.size DESC`, itemId);

export const getFile = (user: User, fileId: number) =>
	get<FileRow>(`SELECT f.* FROM files f JOIN items i ON i.id = f.item_id WHERE ${allowed(user)} AND f.id = ?`, fileId);

export const libraries = (user: User) =>
	all<{ id: number; name: string; kind: 'movies' | 'shows' }>('SELECT id, name, kind FROM libraries ORDER BY name').filter((l) => canSeeLibrary(user, l.id));
