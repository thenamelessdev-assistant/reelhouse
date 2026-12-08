import { config } from '../config.ts';
import { fetchJson } from './http.ts';
import type { Credit, EpisodeMetadata, Metadata, Provider } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export function tmdb(apiKey: string, language = 'en-US'): Provider {
	const call = <T = any>(route: string, params: Record<string, string> = {}) => {
		const url = new URL(config.tmdbUrl + route);
		url.searchParams.set('language', language);
		for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
		// v4 read tokens are JWTs sent as a header; v3 keys go in the query.
		const bearer = apiKey.startsWith('eyJ');
		if (!bearer) url.searchParams.set('api_key', apiKey);
		return fetchJson<T>(url.href, bearer ? { authorization: `Bearer ${apiKey}` } : {});
	};
	const image = (p: string | null | undefined, size: string) => (p ? `${config.tmdbImageUrl}/${size}${p}` : null);
	const path = (kind: 'movie' | 'series') => (kind === 'movie' ? 'movie' : 'tv');
	const yearOf = (d: string | undefined) => (d ? Number(d.slice(0, 4)) || null : null);

	return {
		id: 'tmdb',
		async search(kind, title, year) {
			const params: Record<string, string> = { query: title };
			if (year) params[kind === 'movie' ? 'year' : 'first_air_date_year'] = String(year);
			let data = await call(`/search/${path(kind)}`, params);
			// File years are often off by one; retry without the filter.
			if (year && !data?.results?.length) data = await call(`/search/${path(kind)}`, { query: title });
			return (data?.results ?? []).slice(0, 12).map((r: any) => ({
				provider: 'tmdb' as const,
				id: String(r.id),
				title: r.title ?? r.name,
				year: yearOf(r.release_date ?? r.first_air_date),
				overview: r.overview ?? '',
				posterUrl: image(r.poster_path, 'w342')
			}));
		},
		async details(kind, id): Promise<Metadata | null> {
			const extra = kind === 'movie' ? 'credits,release_dates' : 'aggregate_credits,content_ratings';
			const d = await call(`/${path(kind)}/${encodeURIComponent(id)}`, { append_to_response: extra });
			if (!d) return null;
			const credits = d.credits ?? d.aggregate_credits ?? {};
			const people: Credit[] = [
				...(d.created_by ?? []).map((c: any) => ({ name: c.name, role: 'creator' })),
				...(credits.crew ?? []).filter((c: any) => c.job === 'Director').map((c: any) => ({ name: c.name, role: 'director' })),
				...(credits.cast ?? []).slice(0, 20).map((c: any) => ({ name: c.name, role: 'actor', character: c.character ?? c.roles?.[0]?.character }))
			];
			const certification =
				kind === 'movie'
					? d.release_dates?.results?.find((r: any) => r.iso_3166_1 === 'US')?.release_dates?.find((r: any) => r.certification)?.certification
					: d.content_ratings?.results?.find((r: any) => r.iso_3166_1 === 'US')?.rating;
			const date = d.release_date || d.first_air_date || null;
			return {
				title: d.title ?? d.name,
				year: yearOf(date),
				overview: d.overview || null,
				tagline: d.tagline || null,
				rating: d.vote_average || null,
				certification: certification || null,
				runtime: d.runtime ?? d.episode_run_time?.[0] ?? null,
				premiered: date,
				genres: (d.genres ?? []).map((g: any) => g.name),
				studios: (d.networks?.length ? d.networks : (d.production_companies ?? [])).slice(0, 4).map((c: any) => c.name),
				credits: people,
				posterUrl: image(d.poster_path, 'w500'),
				backdropUrl: image(d.backdrop_path, 'w1280')
			};
		},
		async episodes(seriesId, seasons) {
			const out: EpisodeMetadata[] = [];
			for (const season of seasons) {
				const d = await call(`/tv/${encodeURIComponent(seriesId)}/season/${season}`);
				for (const e of d?.episodes ?? []) {
					out.push({
						season,
						episode: e.episode_number,
						title: e.name,
						overview: e.overview || null,
						premiered: e.air_date || null,
						rating: e.vote_average || null,
						runtime: e.runtime ?? null,
						thumbUrl: image(e.still_path, 'w500')
					});
				}
			}
			return out;
		},
		async seasonPosters(seriesId) {
			const d = await call(`/tv/${encodeURIComponent(seriesId)}`);
			return new Map<number, string>((d?.seasons ?? []).filter((s: any) => s.poster_path).map((s: any) => [s.season_number, image(s.poster_path, 'w500')!]));
		}
	};
}
