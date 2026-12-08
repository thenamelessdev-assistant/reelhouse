// The channel list: fetched automatically, stored locally, refreshed daily.
import type { User } from '../auth.ts';
import { config } from '../config.ts';
import { all, get, getSetting, run, setSetting, transaction } from '../db.ts';
import { log } from '../log.ts';
import { fetchSafe } from '../metadata/http.ts';
import { isStreamUrl, parseM3u, type ParsedChannel, type Source } from './m3u.ts';

const REFRESH_AFTER = 24 * 3_600_000;
const MAX_BYTES = 150 * 1024 * 1024;

export const liveEnabled = () => getSetting('livetv_enabled', '1') === '1';
export const canWatchLive = (user: User | null) => !!user && user.liveTv && liveEnabled();

/** "US, hu gb" -> ["us", "hu", "uk"]; null if anything is not a country code. */
export function parseCountries(input: string): string[] | null {
	const codes = input.toLowerCase().split(/[\s,;]+/).filter(Boolean).map((c) => (c === 'gb' ? 'uk' : c));
	return codes.length && codes.length <= 20 && codes.every((c) => /^[a-z]{2}$/.test(c) || c === 'all') ? [...new Set(codes)] : null;
}

export function defaultCountry() {
	const region = getSetting('metadata_language', 'en-US').split('-')[1]?.toLowerCase() ?? 'us';
	return region === 'gb' ? 'uk' : region;
}

export const sourceSettings = () => ({
	source: getSetting('livetv_source', 'iptv-org') as 'iptv-org' | 'url',
	countries: getSetting('livetv_countries', defaultCountry()),
	url: getSetting('livetv_url')
});

function playlistUrls(): string[] {
	const { source, countries, url } = sourceSettings();
	if (source === 'url') return isStreamUrl(url) ? [url] : [];
	const codes = parseCountries(countries) ?? [defaultCountry()];
	return codes.includes('all') ? [`${config.iptvUrl}/index.m3u`] : codes.map((c) => `${config.iptvUrl}/countries/${c}.m3u`);
}

// Providers often append their whole film catalogue; those are not channels and make lists huge.
const VOD = /\/(movie|series)\/|\.(mp4|mkv|avi)(\?|$)/i;

async function download(url: string, budget: { bytes: number }): Promise<string> {
	const response = await fetchSafe(url);
	if (response.status === 404) throw new Error('No channel list exists there (check the country codes or address)');
	if (!response.ok || !response.body) throw new Error(`The channel list server responded ${response.status}`);
	const kept: string[] = [];
	let entry: string[] = [];
	let rest = '';
	const take = (line: string) => {
		const text = line.trim();
		if (!text || text.length > 8000) return;
		if (text.startsWith('#')) entry.push(text);
		else {
			if (!VOD.test(text)) kept.push(...entry, text);
			entry = [];
		}
	};
	const decoder = new TextDecoder();
	for await (const chunk of response.body) {
		budget.bytes -= chunk.length;
		if (budget.bytes < 0 || kept.length > 200_000) throw new Error('The channel list is too large');
		const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
		rest = lines.pop()!;
		if (rest.length > 8000) rest = rest.slice(0, 8001);
		lines.forEach(take);
	}
	take(rest);
	return kept.join('\n');
}

function store(channels: ParsedChannel[]) {
	transaction(() => {
		run('UPDATE channels SET position = -1');
		const upsert = `INSERT INTO channels (key, name, groups, logo, notes, sources, position) VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(key) DO UPDATE SET name = excluded.name, groups = excluded.groups, logo = excluded.logo, notes = excluded.notes, sources = excluded.sources, position = excluded.position`;
		channels.forEach((c, i) => run(upsert, c.key, c.name, JSON.stringify(c.groups), c.logo, JSON.stringify(c.notes), JSON.stringify(c.sources), i));
		run('DELETE FROM channels WHERE position = -1');
	});
}

let refreshing: Promise<void> | null = null;
let again = false;

async function doRefresh() {
	do {
		again = false;
		const urls = playlistUrls();
		const wanted = JSON.stringify(urls);
		try {
			if (!urls.length) throw new Error('No playlist address is set');
			const budget = { bytes: MAX_BYTES };
			const lists: string[] = [];
			for (const url of urls) lists.push(await download(url, budget));
			const channels = parseM3u(lists.join('\n'));
			// An empty answer is far more likely a broken download than an empty world.
			if (!channels.length) throw new Error('The list contained no channels');
			// Settings changed while downloading: fetch again instead of storing the old choice.
			if (wanted !== JSON.stringify(playlistUrls())) {
				again = true;
				continue;
			}
			store(channels);
			setSetting('livetv_error', '');
			log.info(`Live TV: ${channels.length} channels loaded.`);
		} catch (error) {
			// Addresses may contain provider passwords, so only the message is kept.
			const message = (error as Error).message.replace(/https?:\/\/\S+/gi, '<address>');
			setSetting('livetv_error', message);
			log.warn(`Live TV: could not refresh the channel list: ${message}`);
		}
		setSetting('livetv_checked', String(Date.now()));
	} while (again);
}

export function refreshChannels(): Promise<void> {
	if (refreshing) again = true;
	refreshing ??= doRefresh().finally(() => (refreshing = null));
	return refreshing;
}

function refreshIfDue() {
	if (!liveEnabled() || getSetting('setup_done') !== '1' || refreshing) return;
	const age = Date.now() - Number(getSetting('livetv_checked', '0'));
	// Retry sooner after a failure, e.g. when the network was not up at boot.
	if (age >= (getSetting('livetv_error') ? 3_600_000 : REFRESH_AFTER)) void refreshChannels();
}

export function startLiveRefresh() {
	refreshIfDue();
	setInterval(refreshIfDue, 15 * 60_000).unref();
}

export interface Channel {
	id: number;
	name: string;
	groups: string[];
	logo: string | null;
	notes: string[];
	favorite: boolean;
}

interface Row {
	id: number;
	name: string;
	groups: string;
	logo: string | null;
	notes: string;
	sources: string;
	position: number;
	favorite: number;
}

const toChannel = (r: Row): Channel => ({ id: r.id, name: r.name, groups: JSON.parse(r.groups), logo: r.logo, notes: JSON.parse(r.notes), favorite: !!r.favorite });

const select = (user: User) =>
	`SELECT c.*, EXISTS (SELECT 1 FROM channel_favorites f WHERE f.user_id = ${Number(user.id)} AND f.key = c.key) AS favorite FROM channels c`;

export const CHANNELS_PER_PAGE = 60;

export function browseChannels(user: User, options: { query: string; group: string; favorites: boolean; page: number }) {
	const where = ['1'];
	const params: string[] = [];
	if (options.query) {
		where.push("c.name LIKE ? ESCAPE '\\'");
		params.push(`%${options.query.replace(/[\\%_]/g, '\\$&')}%`);
	}
	if (options.group) {
		where.push('EXISTS (SELECT 1 FROM json_each(c.groups) WHERE value = ?)');
		params.push(options.group);
	}
	if (options.favorites) where.push('favorite = 1');
	const base = `FROM (${select(user)}) c WHERE ${where.join(' AND ')}`;
	return {
		total: get<{ n: number }>(`SELECT COUNT(*) AS n ${base}`, ...params)!.n,
		channels: all<Row>(`SELECT * ${base} ORDER BY favorite DESC, position LIMIT ${CHANNELS_PER_PAGE} OFFSET ?`, ...params, (options.page - 1) * CHANNELS_PER_PAGE).map(toChannel)
	};
}

export const channelGroups = () => all<{ value: string }>('SELECT DISTINCT g.value FROM channels c, json_each(c.groups) g ORDER BY g.value').map((g) => g.value);
export const channelCount = () => get<{ n: number }>('SELECT COUNT(*) AS n FROM channels')!.n;

export function getChannel(user: User, id: number) {
	const row = get<Row>(`${select(user)} WHERE c.id = ?`, id);
	if (!row) return null;
	// A public list must not be able to point the server at devices on the home network.
	const publicOnly = sourceSettings().source === 'iptv-org' && !process.env.IPTV_URL;
	return { ...toChannel(row), position: row.position, publicOnly, sources: JSON.parse(row.sources) as Source[] };
}

/** Neighbours for channel up/down: within favorites when watching one, otherwise the whole list. */
export function adjacentChannels(user: User, id: number) {
	const current = getChannel(user, id);
	if (!current) return { previous: null, next: null };
	const list = all<{ id: number; name: string }>(`SELECT id, name FROM (${select(user)}) WHERE ${current.favorite ? 'favorite = 1' : '1'} ORDER BY position`);
	const i = list.findIndex((c) => c.id === id);
	if (list.length < 2 || i < 0) return { previous: null, next: null };
	return { previous: list[(i + list.length - 1) % list.length], next: list[(i + 1) % list.length] };
}

export function setChannelFavorite(user: User, id: number, favorite: boolean) {
	const sql = favorite
		? 'INSERT OR IGNORE INTO channel_favorites (user_id, key) SELECT ?, key FROM channels WHERE id = ?'
		: 'DELETE FROM channel_favorites WHERE user_id = ? AND key = (SELECT key FROM channels WHERE id = ?)';
	run(sql, user.id, id);
}
