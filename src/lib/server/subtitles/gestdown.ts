// https://gestdown.info: TV subtitles (Addic7ed and others) without any account.
import { config } from '../config.ts';
import { fetchSafe } from '../metadata/http.ts';
import { normalise, shortLanguage } from '../parse.ts';
import { rank } from './match.ts';
import type { SubtitleProvider, Wanted } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const shows = new Map<string, string | null>();

async function get(route: string): Promise<any> {
	const response = await fetchSafe(config.gestdownUrl + route);
	if (response.status === 404) return null;
	// 423 means it is still collecting; try again another time.
	if (!response.ok) throw new Error(`Gestdown responded ${response.status}`);
	return response.json();
}

async function showId(wanted: Wanted) {
	const key = `${wanted.title}|${wanted.year}|${wanted.tmdbId}`;
	if (!shows.has(key)) {
		const found: any[] = (await get(`/shows/search/${encodeURIComponent(wanted.title)}`))?.shows ?? [];
		const names = [wanted.year ? `${wanted.title} ${wanted.year}` : null, wanted.title].filter(Boolean).map((n) => normalise(n!));
		const match = found.find((s) => wanted.tmdbId && String(s.tmdbId) === wanted.tmdbId) ?? names.map((n) => found.find((s) => normalise(s.name) === n)).find(Boolean);
		if (shows.size > 2000) shows.clear();
		shows.set(key, match?.id ?? null);
	}
	return shows.get(key);
}

export const gestdown: SubtitleProvider = {
	id: 'gestdown',
	async search(wanted, language) {
		if (wanted.kind !== 'episode') return [];
		const id = await showId(wanted);
		if (!id) return [];
		const data = await get(`/subtitles/get/${encodeURIComponent(id)}/${wanted.season}/${wanted.episode}/${shortLanguage(language)}`);
		const results = (data?.matchingSubtitles ?? [])
			.filter((s: any) => s.completed && s.subtitleId)
			.map((s: any) => ({ provider: 'gestdown' as const, id: String(s.subtitleId), release: String(s.version ?? ''), exact: false, hearingImpaired: !!s.hearingImpaired, downloads: Number(s.downloadCount) || 0 }));
		return rank(results, wanted.fileName);
	},
	async download(id) {
		const response = await fetchSafe(`${config.gestdownUrl}/subtitles/download/${encodeURIComponent(id)}`);
		if (!response.ok) throw new Error(`Subtitle download responded ${response.status}`);
		return Buffer.from(await response.arrayBuffer());
	}
};
