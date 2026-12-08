// Keyless TV metadata (https://www.tvmaze.com/api, CC BY-SA).
import { config } from '../config.ts';
import { fetchJson } from './http.ts';
import type { Provider } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const stripHtml = (s: string | null | undefined) =>
	s ? s.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim() || null : null;

const year = (d: string | undefined) => (d ? Number(d.slice(0, 4)) || null : null);

export const tvmaze: Provider = {
	id: 'tvmaze',
	async search(kind, title) {
		if (kind !== 'series') return [];
		const data = await fetchJson<any[]>(`${config.tvmazeUrl}/search/shows?q=${encodeURIComponent(title)}`);
		return (data ?? []).slice(0, 12).map(({ show }) => ({
			provider: 'tvmaze' as const,
			id: String(show.id),
			title: show.name,
			year: year(show.premiered),
			overview: stripHtml(show.summary) ?? '',
			posterUrl: show.image?.medium ?? null
		}));
	},
	async details(_kind, id) {
		const d = await fetchJson<any>(`${config.tvmazeUrl}/shows/${encodeURIComponent(id)}?embed[]=cast&embed[]=images`);
		if (!d) return null;
		const background = d._embedded?.images?.find((i: any) => i.type === 'background');
		return {
			title: d.name,
			year: year(d.premiered),
			overview: stripHtml(d.summary),
			rating: d.rating?.average ?? null,
			runtime: d.averageRuntime ?? d.runtime ?? null,
			premiered: d.premiered ?? null,
			genres: d.genres ?? [],
			studios: [d.network?.name ?? d.webChannel?.name].filter(Boolean),
			credits: (d._embedded?.cast ?? []).slice(0, 20).map((c: any) => ({ name: c.person.name, role: 'actor', character: c.character?.name })),
			posterUrl: d.image?.original ?? d.image?.medium ?? null,
			backdropUrl: background?.resolutions?.original?.url ?? null
		};
	},
	async episodes(seriesId, seasons) {
		const data = await fetchJson<any[]>(`${config.tvmazeUrl}/shows/${encodeURIComponent(seriesId)}/episodes?specials=1`);
		return (data ?? [])
			.filter((e) => e.number !== null && seasons.includes(e.season))
			.map((e) => ({
				season: e.season,
				episode: e.number,
				title: e.name,
				overview: stripHtml(e.summary),
				premiered: e.airdate || null,
				rating: e.rating?.average ?? null,
				runtime: e.runtime ?? null,
				thumbUrl: e.image?.original ?? e.image?.medium ?? null
			}));
	}
};
