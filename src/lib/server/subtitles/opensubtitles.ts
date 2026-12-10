// https://opensubtitles.stoplight.io: needs the user's own API key; an account raises the daily quota.
import { config } from '../config.ts';
import { fetchSafe } from '../metadata/http.ts';
import { languageCode, normalise, shortLanguage } from '../parse.ts';
import { rank } from './match.ts';
import { ProviderPaused, type SubtitleProvider } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Credentials {
	apiKey: string;
	username: string;
	password: string;
}

const HOUR = 3_600_000;
const VARIANTS: Record<string, string> = { pt: 'pt-br,pt-pt', zh: 'zh-cn,zh-tw' };

let login: { for: string; token: string; base: string; at: number } | null = null;
export let downloadsLeft: number | null = null;

export function opensubtitles(credentials: Credentials): SubtitleProvider {
	const identity = JSON.stringify(credentials);

	async function call(base: string, route: string, init: { body?: object; token?: string } = {}): Promise<any> {
		const headers: Record<string, string> = { 'api-key': credentials.apiKey, 'user-agent': 'Reelhouse v1.2', accept: 'application/json' };
		if (init.token) headers.authorization = `Bearer ${init.token}`;
		const url = base + route;
		const response = init.body
			? await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(init.body), signal: AbortSignal.timeout(20_000) })
			: await fetchSafe(url, headers);
		if (response.ok) return response.json();
		const data: any = await response.json().catch(() => null);
		if (route === '/download' && response.status === 429) {
			const wait = Number(response.headers.get('retry-after')) || 60;
			throw new ProviderPaused('OpenSubtitles asked us to slow down', Date.now() + wait * 1000);
		}
		// Their rules: do not retry credentials that were refused. Saving the settings clears this.
		if (route === '/login' && (response.status === 400 || response.status === 401)) {
			throw new ProviderPaused('OpenSubtitles rejected the username or password', Number.MAX_SAFE_INTEGER);
		}
		if (response.status === 406) {
			downloadsLeft = 0;
			const reset = Date.parse(data?.reset_time_utc ?? '');
			throw new ProviderPaused('The OpenSubtitles daily download limit is used up', reset > Date.now() ? reset : Date.now() + 12 * HOUR);
		}
		if (response.status === 401 || response.status === 403) {
			login = null;
			throw new ProviderPaused('OpenSubtitles rejected the API key or account', Date.now() + HOUR);
		}
		throw new Error(`OpenSubtitles responded ${response.status}`);
	}

	async function session() {
		if (!credentials.username || !credentials.password) return { base: config.opensubtitlesUrl, token: undefined };
		if (login?.for !== identity || Date.now() - login.at > 12 * HOUR) {
			const data = await call(config.opensubtitlesUrl, '/login', { body: { username: credentials.username, password: credentials.password } });
			// VIP accounts are told to use another host; never send the token anywhere else.
			const host = String(data.base_url ?? '');
			const base = /^[a-z0-9-]+\.opensubtitles\.com$/.test(host) ? `https://${host}/api/v1` : config.opensubtitlesUrl;
			login = { for: identity, token: data.token, base, at: Date.now() };
		}
		return { base: login.base, token: login.token };
	}

	return {
		id: 'opensubtitles',
		async search(wanted, language) {
			const short = shortLanguage(language);
			const params: Record<string, string> = { languages: VARIANTS[short] ?? short, moviehash: wanted.hash };
			if (wanted.kind === 'movie') {
				if (wanted.tmdbId) params.tmdb_id = wanted.tmdbId;
				else params.query = wanted.title.toLowerCase();
			} else {
				params.season_number = String(wanted.season);
				params.episode_number = String(wanted.episode);
				if (wanted.tmdbId) params.parent_tmdb_id = wanted.tmdbId;
				else params.query = wanted.title.toLowerCase();
			}
			// The API wants parameters sorted, and redirects otherwise.
			const query = new URLSearchParams(params);
			query.sort();
			const data = await call(config.opensubtitlesUrl, `/subtitles?${query}`);
			const sameTitle = (name: unknown) => normalise(String(name ?? '')) === normalise(wanted.title);
			const results = (data?.data ?? []).flatMap((entry: any) => {
				const a = entry.attributes ?? {};
				const f = a.feature_details ?? {};
				const file = a.files?.[0];
				const exact = a.moviehash_match === true;
				if (!file || a.foreign_parts_only || a.ai_translated || a.machine_translated) return [];
				if (languageCode(String(a.language).split('-')[0]) !== language) return [];
				if (wanted.kind === 'episode' && (f.season_number !== wanted.season || f.episode_number !== wanted.episode)) return [];
				// A remake shares the title with its original; episode years should follow the series start.
				if (!exact && !wanted.tmdbId && wanted.kind === 'episode' && wanted.year && f.year) {
					if (f.year < wanted.year - 1 || f.year > wanted.year + (wanted.season ?? 1) * 2 + 1) return [];
				}
				// A text search also returns other films with similar names.
				if (!exact && !wanted.tmdbId) {
					if (!sameTitle(wanted.kind === 'movie' ? f.title : f.parent_title)) return [];
					if (wanted.kind === 'movie' && wanted.year && f.year && Math.abs(f.year - wanted.year) > 1) return [];
				}
				return [{ provider: 'opensubtitles' as const, id: String(file.file_id), release: String(a.release || file.file_name || ''), exact, hearingImpaired: !!a.hearing_impaired, downloads: Number(a.download_count) || 0 }];
			});
			return rank(wanted.exactOnly ? results.filter((r: { exact: boolean }) => r.exact) : results, wanted.fileName);
		},
		async download(id) {
			const { base, token } = await session();
			const data = await call(base, '/download', { body: { file_id: Number(id), sub_format: 'srt' }, token });
			if (typeof data.remaining === 'number') downloadsLeft = Math.max(0, data.remaining);
			if (!/^https?:\/\//i.test(data.link ?? '')) throw new Error('OpenSubtitles returned no download link');
			const response = await fetchSafe(data.link);
			if (!response.ok) throw new Error(`Subtitle download responded ${response.status}`);
			return Buffer.from(await response.arrayBuffer());
		}
	};
}
