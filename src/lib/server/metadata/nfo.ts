// Kodi/Jellyfin style .nfo files. Only the flat tags we display, no full XML parser needed.
import type { Credit, EpisodeMetadata, Metadata } from './types.ts';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

const decode = (s: string) =>
	s
		.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
		.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, e: string) => {
			if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? whole;
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
			return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
		})
		.trim();

const blocks = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) => m[1]);
const text = (xml: string, name: string) => {
	const value = blocks(xml, name)[0];
	return value === undefined ? null : decode(value) || null;
};
const texts = (xml: string, name: string) => blocks(xml, name).map(decode).filter(Boolean);
const num = (v: string | null) => (v && Number.isFinite(Number(v)) ? Number(v) : null);

export function parseNfo(xml: string): (Metadata & { tmdbId: string | null; season: number | null; episode: number | null }) | null {
	if (!/<(movie|tvshow|episodedetails)[\s>]/i.test(xml)) return null;
	const body = xml.replace(/<(actor|set|fileinfo|ratings)[\s>][\s\S]*?<\/\1>/gi, '');
	const title = text(body, 'title');
	if (!title) return null;
	const credits: Credit[] = [
		...texts(body, 'director').map((name) => ({ name, role: 'director' })),
		...blocks(xml, 'actor').slice(0, 20).flatMap((a) => {
			const name = text(a, 'name');
			return name ? [{ name, role: 'actor', character: text(a, 'role') ?? undefined }] : [];
		})
	];
	const premiered = text(body, 'premiered') ?? text(body, 'aired');
	return {
		title,
		year: num(text(body, 'year')) ?? (premiered ? Number(premiered.slice(0, 4)) || null : null),
		overview: text(body, 'plot'),
		tagline: text(body, 'tagline'),
		rating: num(text(body, 'rating')) ?? num(text(blocks(xml, 'ratings')[0] ?? '', 'value')),
		certification: text(body, 'mpaa'),
		runtime: num(text(body, 'runtime')),
		premiered,
		genres: texts(body, 'genre'),
		studios: texts(body, 'studio'),
		credits,
		tmdbId: /<uniqueid[^>]*type=["']tmdb["'][^>]*>\s*(\d+)\s*</i.exec(xml)?.[1] ?? text(body, 'tmdbid'),
		season: num(text(body, 'season')),
		episode: num(text(body, 'episode'))
	};
}

export const nfoEpisode = (xml: string, season: number, episode: number): EpisodeMetadata | null => {
	const m = parseNfo(xml);
	return m ? { season, episode, title: m.title, overview: m.overview, premiered: m.premiered, rating: m.rating, runtime: m.runtime } : null;
};
