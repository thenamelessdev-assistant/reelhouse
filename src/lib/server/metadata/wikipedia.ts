// Keyless movie fallback: title, summary and poster from Wikipedia. Far thinner than TMDB.
import { config } from '../config.ts';
import { normalise } from '../parse.ts';
import { fetchJson } from './http.ts';
import type { Provider } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
const baseTitle = (t: string) => t.replace(/\s*\([^)]*\)$/, '');
const isFilm = (description: string) => /\b(film|movie)\b/i.test(description) && !/\b(series|soundtrack|franchise|festival)\b/i.test(description);

export const wikipedia: Provider = {
	id: 'wikipedia',
	async search(kind, title, year) {
		if (kind !== 'movie') return [];
		const url = new URL(`${config.wikipediaUrl}/w/api.php`);
		url.search = new URLSearchParams({
			action: 'query',
			format: 'json',
			generator: 'search',
			gsrsearch: `${title} ${year ?? ''} film`,
			gsrlimit: '10',
			prop: 'pageimages|description|extracts',
			piprop: 'thumbnail',
			pithumbsize: '500',
			pilicense: 'any',
			exintro: '1',
			explaintext: '1',
			exsentences: '4',
			exlimit: 'max'
		}).toString();
		const data = await fetchJson<any>(url.href);
		return Object.values<any>(data?.query?.pages ?? {})
			.sort((a, b) => a.index - b.index)
			.filter((p) => isFilm(p.description ?? ''))
			.map((p) => ({
				provider: 'wikipedia' as const,
				id: String(p.pageid),
				title: baseTitle(p.title),
				year: Number(/\b(19|20)\d{2}\b/.exec(p.description ?? '')?.[0]) || null,
				overview: p.extract ?? '',
				posterUrl: p.thumbnail?.source ?? null
			}));
	},
	async details(_kind, id) {
		const url = new URL(`${config.wikipediaUrl}/w/api.php`);
		url.search = new URLSearchParams({
			action: 'query', format: 'json', pageids: id, prop: 'pageimages|description|extracts',
			piprop: 'thumbnail', pithumbsize: '500', pilicense: 'any', exintro: '1', explaintext: '1'
		}).toString();
		const data = await fetchJson<any>(url.href);
		const page = data?.query?.pages?.[id];
		if (!page || page.missing !== undefined) return null;
		const description: string = page.description ?? '';
		const director = /\b(?:film|movie)\b.*\b(?:directed )?by (.+)$/i.exec(description)?.[1];
		return {
			title: baseTitle(page.title),
			year: Number(/\b(19|20)\d{2}\b/.exec(description)?.[0]) || null,
			overview: page.extract?.trim() || null,
			credits: director ? [{ name: director, role: 'director' }] : [],
			posterUrl: page.thumbnail?.source ?? null
		};
	},
	async episodes() {
		return [];
	}
};

export const sameTitle = (a: string, b: string) => normalise(a) === normalise(b);
