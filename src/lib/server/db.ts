import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import path from 'node:path';
import { config, ensureDir } from './config.ts';

// Append-only: each entry upgrades the schema by one version.
const migrations = [
	`
	CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
	CREATE TABLE users (
		id INTEGER PRIMARY KEY,
		username TEXT NOT NULL UNIQUE COLLATE NOCASE,
		password_hash TEXT NOT NULL,
		is_admin INTEGER NOT NULL DEFAULT 0,
		library_ids TEXT, -- JSON array, NULL means every library
		audio_language TEXT NOT NULL DEFAULT '',
		subtitle_language TEXT NOT NULL DEFAULT '',
		autoplay INTEGER NOT NULL DEFAULT 1,
		created_at INTEGER NOT NULL
	);
	CREATE TABLE sessions (
		token_hash TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		expires_at INTEGER NOT NULL
	);
	CREATE TABLE libraries (
		id INTEGER PRIMARY KEY,
		name TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('movies', 'shows')),
		path TEXT NOT NULL UNIQUE,
		scanned_at INTEGER
	);
	CREATE TABLE items (
		id INTEGER PRIMARY KEY,
		library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
		kind TEXT NOT NULL CHECK (kind IN ('movie', 'series', 'season', 'episode')),
		key TEXT NOT NULL,
		parent_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
		series_id INTEGER REFERENCES items(id) ON DELETE CASCADE,
		title TEXT NOT NULL,
		sort_title TEXT NOT NULL,
		year INTEGER,
		season_number INTEGER,
		episode_number INTEGER,
		episode_end INTEGER,
		overview TEXT,
		tagline TEXT,
		rating REAL,
		certification TEXT,
		runtime INTEGER,
		premiered TEXT,
		genres TEXT NOT NULL DEFAULT '[]',
		studios TEXT NOT NULL DEFAULT '[]',
		credits TEXT NOT NULL DEFAULT '[]',
		poster TEXT,
		backdrop TEXT,
		thumb TEXT,
		provider TEXT,
		provider_id TEXT,
		match_status TEXT NOT NULL DEFAULT 'pending',
		folder TEXT,
		added_at INTEGER NOT NULL,
		UNIQUE (library_id, key)
	);
	CREATE INDEX items_parent ON items(parent_id);
	CREATE INDEX items_series ON items(series_id);
	CREATE INDEX items_browse ON items(library_id, kind, sort_title);
	CREATE INDEX items_added ON items(added_at);
	CREATE TABLE files (
		id INTEGER PRIMARY KEY,
		item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
		path TEXT NOT NULL UNIQUE,
		size INTEGER NOT NULL,
		mtime INTEGER NOT NULL,
		duration REAL NOT NULL DEFAULT 0,
		info TEXT, -- JSON MediaInfo, NULL when ffprobe failed
		keyframes TEXT
	);
	CREATE INDEX files_item ON files(item_id);
	CREATE TABLE userdata (
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
		position REAL NOT NULL DEFAULT 0,
		watched INTEGER NOT NULL DEFAULT 0,
		favorite INTEGER NOT NULL DEFAULT 0,
		last_played_at INTEGER,
		PRIMARY KEY (user_id, item_id)
	);
	`,
	// Watch state of items whose files vanished, restored if they come back.
	`
	CREATE TABLE history (
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
		key TEXT NOT NULL,
		position REAL NOT NULL,
		watched INTEGER NOT NULL,
		favorite INTEGER NOT NULL,
		last_played_at INTEGER,
		PRIMARY KEY (user_id, library_id, key)
	);
	`,
	// Live TV. Accounts that were limited to certain libraries do not get it automatically.
	`
	CREATE TABLE channels (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		key TEXT NOT NULL UNIQUE,
		name TEXT NOT NULL,
		groups TEXT NOT NULL,
		logo TEXT,
		notes TEXT NOT NULL,
		sources TEXT NOT NULL,
		position INTEGER NOT NULL
	);
	CREATE INDEX channels_position ON channels(position);
	CREATE TABLE channel_favorites (
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		key TEXT NOT NULL,
		PRIMARY KEY (user_id, key)
	);
	ALTER TABLE users ADD COLUMN live_tv INTEGER NOT NULL DEFAULT 1;
	UPDATE users SET live_tv = 0 WHERE is_admin = 0 AND library_ids IS NOT NULL;
	`,
	// Fetched subtitles, and searches that found nothing.
	`
	CREATE TABLE downloaded_subtitles (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		language TEXT NOT NULL,
		hearing_impaired INTEGER NOT NULL,
		UNIQUE (file_id, name)
	);
	CREATE TABLE subtitle_searches (
		file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
		language TEXT NOT NULL,
		retry_at INTEGER NOT NULL,
		PRIMARY KEY (file_id, language)
	);
	-- Removed by an admin; keyed by content so renames and setting changes keep it.
	CREATE TABLE subtitle_dismissed (hash TEXT NOT NULL, language TEXT NOT NULL, PRIMARY KEY (hash, language));
	-- Downloads that turned out to be broken.
	CREATE TABLE subtitle_rejected (provider TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (provider, id));
	`
];

let instance: DatabaseSync | undefined;

export function db(): DatabaseSync {
	if (instance) return instance;
	const database = new DatabaseSync(path.join(ensureDir(config.configDir), 'reelhouse.db'));
	database.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
	const { user_version } = database.prepare('PRAGMA user_version').get() as { user_version: number };
	for (let v = user_version; v < migrations.length; v++) {
		database.exec(`BEGIN; ${migrations[v]}; PRAGMA user_version = ${v + 1}; COMMIT;`);
	}
	return (instance = database);
}

export const all = <T>(sql: string, ...params: SQLInputValue[]) => db().prepare(sql).all(...params) as T[];
export const get = <T>(sql: string, ...params: SQLInputValue[]) => db().prepare(sql).get(...params) as T | undefined;
export const run = (sql: string, ...params: SQLInputValue[]) => db().prepare(sql).run(...params);

/** Synchronous only: awaiting inside would let other requests join the transaction. */
export function transaction<T>(fn: () => T): T {
	db().exec('BEGIN');
	try {
		const result = fn();
		db().exec('COMMIT');
		return result;
	} catch (error) {
		db().exec('ROLLBACK');
		throw error;
	}
}

export function getSetting(key: string, fallback = ''): string {
	return get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? fallback;
}

export function setSetting(key: string, value: string) {
	run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
