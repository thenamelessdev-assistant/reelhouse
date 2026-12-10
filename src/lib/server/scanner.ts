import { watch, type FSWatcher } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { all, get, getSetting, run, transaction } from './db.ts';
import { log } from './log.ts';
import { refreshPending } from './metadata/index.ts';
import { isIgnoredDir, isIgnoredFile, normalise, parseEpisode, parseSeasonFolder, parseSeasonPack, parseTitle, sortTitle, VIDEO_EXTENSIONS } from './parse.ts';
import { probe, type MediaInfo } from './probe.ts';
import { fetchMissingSubtitles } from './subtitles/fetch.ts';

export interface Library {
	id: number;
	name: string;
	kind: 'movies' | 'shows';
	path: string;
	scanned_at: number | null;
}

interface Found {
	path: string;
	size: number;
	mtime: number;
}

async function walk(root: string) {
	const files: Found[] = [];
	const unreadable: string[] = [];
	const seenDirs = new Set<string>();
	async function visit(dir: string, depth: number) {
		let entries;
		try {
			// Symlinked folders are followed, so guard against loops.
			const info = await stat(dir);
			const identity = `${info.dev}:${info.ino}`;
			if (seenDirs.has(identity)) return;
			seenDirs.add(identity);
			entries = await readdir(dir, { withFileTypes: true });
		} catch (error) {
			unreadable.push(dir);
			log.warn(`Cannot read ${dir}: ${(error as Error).message}`);
			return;
		}
		for (const entry of entries) {
			const full = path.join(dir, entry.name);
			let isDir = entry.isDirectory();
			let info;
			if (entry.isSymbolicLink() || entry.isFile()) {
				try {
					info = await stat(full);
					isDir = info.isDirectory();
				} catch {
					// A dead link or flaky share is "unreadable", not "deleted".
					unreadable.push(full);
					continue;
				}
			}
			if (isDir) {
				if (depth < 8 && !isIgnoredDir(entry.name)) await visit(full, depth + 1);
			} else if (info && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && !isIgnoredFile(path.parse(entry.name).name) && info.size > 0) {
				files.push({ path: full, size: info.size, mtime: Math.floor(info.mtimeMs) });
			}
		}
	}
	await visit(root, 0);
	files.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
	return { files, unreadable };
}

interface NewItem {
	kind: 'movie' | 'series' | 'season' | 'episode';
	key: string;
	title: string;
	year?: number | null;
	parentId?: number;
	seriesId?: number;
	season?: number;
	episode?: number;
	episodeEnd?: number | null;
	folder?: string | null;
}

function ensureItem(libraryId: number, n: NewItem): number {
	const existing = get<{ id: number; folder: string | null; episode_end: number | null }>('SELECT id, folder, episode_end FROM items WHERE library_id = ? AND key = ?', libraryId, n.key);
	if (existing) {
		if (n.folder !== undefined && n.folder !== existing.folder) run('UPDATE items SET folder = ? WHERE id = ?', n.folder, existing.id);
		if (n.kind === 'episode' && (n.episodeEnd ?? null) !== existing.episode_end) run('UPDATE items SET episode_end = ? WHERE id = ?', n.episodeEnd ?? null, existing.id);
		return existing.id;
	}
	const result = run(
		`INSERT INTO items (library_id, kind, key, parent_id, series_id, title, sort_title, year, season_number, episode_number, episode_end, folder, added_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		libraryId, n.kind, n.key, n.parentId ?? null, n.seriesId ?? null, n.title, sortTitle(n.title), n.year ?? null,
		n.season ?? null, n.episode ?? null, n.episodeEnd ?? null, n.folder ?? null, Date.now()
	);
	const id = Number(result.lastInsertRowid);
	run(
		'INSERT INTO userdata (user_id, item_id, position, watched, favorite, last_played_at) SELECT user_id, ?, position, watched, favorite, last_played_at FROM history WHERE library_id = ? AND key = ?',
		id, libraryId, n.key
	);
	run('DELETE FROM history WHERE library_id = ? AND key = ?', libraryId, n.key);
	return id;
}

/** Decides which movie or episode a file is, creating the rows it needs. Returns null if unrecognisable. */
function placeFile(library: Library, file: string): number | null {
	const relative = path.relative(library.path, file).split(path.sep);
	const base = path.parse(file).name;
	const parentName = relative.length > 1 ? relative[relative.length - 2] : null;

	if (library.kind === 'movies') {
		const fromFolder = parentName ? parseTitle(parentName) : null;
		const fromFile = parseTitle(base);
		// "Heat (1995)/heat.mkv": the folder is the better source when it carries the year.
		const useFolder = !!fromFolder?.year && (!fromFile.year || fromFile.year === fromFolder.year);
		const generic = !!fromFolder && /^(movie|video|film|main)$/i.test(fromFile.title);
		const { title, year } = useFolder || generic ? fromFolder! : fromFile;
		const disc = /[\s._-](?:cd|dis[ck])[\s._-]?(\d)$/i.exec(base)?.[1];
		const dir = path.dirname(file);
		const ownFolder = parentName && (useFolder || generic || normalise(parseTitle(parentName).title) === normalise(title)) ? dir : null;
		// Discs of a split movie are separate entries, not alternative versions.
		return ensureItem(library.id, { kind: 'movie', key: `movie:${normalise(title)}:${year ?? ''}${disc ? `:cd${disc}` : ''}`, title: disc ? `${title} (CD ${disc})` : title, year, folder: ownFolder });
	}

	const inSeriesFolder = relative.length > 1 && parseSeasonFolder(relative[0]) === null;
	// "Severance.S01.1080p/" is a season pack: series name and season in one folder.
	const pack = inSeriesFolder ? parseSeasonPack(relative[0]) : null;
	const folderSeason = (parentName ? parseSeasonFolder(parentName) : null) ?? pack?.season ?? null;
	const parsed = parseEpisode(base, folderSeason);
	if (!parsed) return null;

	const rawSeries = inSeriesFolder ? (pack?.name ?? relative[0]) : base.replace(/_/g, ' ').split(/\bs\d{1,3}[\s._-]*e\d|\b\d{1,2}x\d{2}|\s-\s/i)[0];
	const { title, year } = parseTitle(rawSeries || base);
	const seriesKey = `${normalise(title)}:${year ?? ''}`;
	const seriesId = ensureItem(library.id, { kind: 'series', key: `series:${seriesKey}`, title, year, folder: inSeriesFolder && !pack ? path.join(library.path, relative[0]) : null });
	const seasonId = ensureItem(library.id, {
		kind: 'season',
		key: `season:${seriesKey}:${parsed.season}`,
		title: parsed.season === 0 ? 'Specials' : `Season ${parsed.season}`,
		parentId: seriesId,
		seriesId,
		season: parsed.season,
		folder: parentName && (parseSeasonFolder(parentName) !== null || pack) ? path.dirname(file) : null
	});
	return ensureItem(library.id, {
		kind: 'episode',
		key: `episode:${seriesKey}:${parsed.season}:${parsed.episode}`,
		title: parsed.title ?? `Episode ${parsed.episode}`,
		parentId: seasonId,
		seriesId,
		season: parsed.season,
		episode: parsed.episode,
		episodeEnd: parsed.episodeEnd
	});
}

function prune(libraryId: number) {
	const orphaned = [
		"kind IN ('movie', 'episode') AND NOT EXISTS (SELECT 1 FROM files f WHERE f.item_id = items.id)",
		"kind = 'season' AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)",
		"kind = 'series' AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)"
	];
	for (const condition of orphaned) {
		run(
			`INSERT OR REPLACE INTO history SELECT u.user_id, items.library_id, items.key, u.position, u.watched, u.favorite, u.last_played_at
			 FROM userdata u JOIN items ON items.id = u.item_id WHERE items.library_id = ? AND ${condition}`,
			libraryId
		);
		run(`DELETE FROM items WHERE library_id = ? AND ${condition}`, libraryId);
	}
}

export const status = { running: false, library: '', phase: '', done: 0, total: 0 };

async function scanFiles(library: Library) {
	const { files, unreadable } = await walk(library.path);
	const known = new Map(
		all<{ id: number; path: string; size: number; mtime: number; item_id: number; failed: number }>(
			'SELECT f.id, f.path, f.size, f.mtime, f.item_id, f.info IS NULL AS failed FROM files f JOIN items i ON i.id = f.item_id WHERE i.library_id = ?',
			library.id
		).map((f) => [f.path, f])
	);

	// An unmounted drive looks like an empty folder. Never wipe watch history because of that.
	if (!files.length && known.size) {
		log.warn(`"${library.name}": no videos found at ${library.path} but ${known.size} are known. Keeping them (is the drive mounted?).`);
		return;
	}

	status.phase = 'Reading files';
	status.total = files.length;
	let added = 0;
	for (const [index, file] of files.entries()) {
		status.done = index;
		// Unchanged files involve no I/O; let requests through on large libraries.
		if (index % 200 === 199) await new Promise((resolve) => setImmediate(resolve));
		const old = known.get(file.path);
		known.delete(file.path);
		const unchanged = old && old.size === file.size && old.mtime === file.mtime && !old.failed;
		let info: MediaInfo | null = null;
		if (!unchanged) {
			try {
				info = await probe(file.path);
			} catch (error) {
				log.warn(`ffprobe failed for ${file.path}: ${(error as Error).message.split('\n')[0]}`);
			}
		}
		// One transaction per file, so a library deleted mid-scan fails cleanly.
		transaction(() => {
			const itemId = placeFile(library, file.path);
			if (itemId === null) {
				if (!old) log.warn(`Skipped ${file.path}: no season/episode number in the name.`);
				return;
			}
			if (unchanged) {
				if (old.item_id !== itemId) run('UPDATE files SET item_id = ? WHERE id = ?', itemId, old.id);
				return;
			}
			if (!old) added++;
			// A replaced video needs new subtitles.
			else {
				run('DELETE FROM downloaded_subtitles WHERE file_id = ?', old.id);
				run('DELETE FROM subtitle_searches WHERE file_id = ?', old.id);
			}
			run(
				`INSERT INTO files (item_id, path, size, mtime, duration, info) VALUES (?, ?, ?, ?, ?, ?)
				 ON CONFLICT(path) DO UPDATE SET item_id = excluded.item_id, size = excluded.size, mtime = excluded.mtime, duration = excluded.duration, info = excluded.info, keyframes = NULL`,
				itemId, file.path, file.size, file.mtime, info?.duration ?? 0, info ? JSON.stringify(info) : null
			);
		});
	}

	let removed = 0;
	transaction(() => {
		for (const gone of known.values()) {
			if (unreadable.some((p) => gone.path === p || gone.path.startsWith(p + path.sep))) continue;
			run('DELETE FROM files WHERE id = ?', gone.id);
			removed++;
		}
		prune(library.id);
		run('UPDATE libraries SET scanned_at = ? WHERE id = ?', Date.now(), library.id);
	});
	if (added || removed) log.info(`"${library.name}": ${added} added, ${removed} removed.`);
}

const queue = new Set<number>();
let current: Promise<void> | null = null;
let metadata: Promise<void> | null = null;
let metadataDirty = false;

const idle = () => Object.assign(status, { running: false, library: '', phase: '', done: 0, total: 0 });

// Separate from file scanning, so new files show up even during a long first metadata run.
async function fetchMetadata() {
	try {
		while (metadataDirty) {
			metadataDirty = false;
			await refreshPending((done, total) => {
				if (!current) Object.assign(status, { library: '', phase: 'Fetching metadata', done, total });
			});
		}
	} catch (error) {
		log.error(`Metadata refresh failed: ${(error as Error).message}`);
	} finally {
		metadata = null;
		if (!current) {
			idle();
			// After metadata, so titles and ids are as good as they get.
			void fetchMissingSubtitles();
		}
	}
}

async function drain() {
	status.running = true;
	// Yield first so `current` is assigned before the loop can finish.
	await null;
	while (queue.size) {
		const [id] = queue;
		queue.delete(id);
		try {
			const library = get<Library>('SELECT * FROM libraries WHERE id = ?', id);
			if (!library) continue;
			Object.assign(status, { library: library.name, phase: 'Looking for files', done: 0, total: 0 });
			await scanFiles(library);
		} catch (error) {
			log.error(`Scan failed: ${(error as Error).message}`);
		}
	}
	current = null;
	metadataDirty = true;
	if (!metadata) {
		status.phase = 'Fetching metadata';
		metadata = fetchMetadata();
	}
}

/** Queues libraries (all when omitted). Resolves when their files have been read. */
export function scan(libraryId?: number): Promise<void> {
	const ids = libraryId ? [libraryId] : all<{ id: number }>('SELECT id FROM libraries').map((l) => l.id);
	for (const id of ids) queue.add(id);
	current ??= drain();
	return current;
}

let watchers: FSWatcher[] = [];
const debounce = new Map<number, NodeJS.Timeout>();

export function watchLibraries() {
	for (const w of watchers) w.close();
	watchers = [];
	for (const library of all<Library>('SELECT * FROM libraries')) {
		try {
			const watcher = watch(library.path, { recursive: true }, () => {
				clearTimeout(debounce.get(library.id));
				// Long enough that a file being copied has usually settled; a later change rescans anyway.
				debounce.set(library.id, setTimeout(() => void scan(library.id), 20_000).unref());
			});
			watcher.on('error', (error) => log.warn(`Watching ${library.path} failed: ${error.message}`));
			watchers.push(watcher);
		} catch (error) {
			log.warn(`Cannot watch ${library.path}: ${(error as Error).message}. Scheduled scans still run.`);
		}
	}
}

let lastScheduled = Date.now();

export function startBackground() {
	watchLibraries();
	void scan();
	// Network shares send no file events, so rescan on a timer as well.
	setInterval(() => {
		const hours = Number(getSetting('scan_hours', '6'));
		if (hours > 0 && Date.now() - lastScheduled >= hours * 3_600_000) {
			lastScheduled = Date.now();
			void scan();
		}
	}, 60_000).unref();
}
