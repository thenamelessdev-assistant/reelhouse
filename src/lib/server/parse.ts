// Filename parsing. Pure functions, covered by tests/unit/parse.test.ts.

export const VIDEO_EXTENSIONS = new Set(['.mkv', '.mp4', '.m4v', '.avi', '.mov', '.wmv', '.ts', '.m2ts', '.webm', '.mpg', '.mpeg', '.flv', '.ogv']);
export const SUBTITLE_EXTENSIONS = new Set(['.srt', '.vtt', '.ass', '.ssa']);

const EXTRAS_DIRS = new Set(['extras', 'featurettes', 'behind the scenes', 'deleted scenes', 'interviews', 'trailers', 'trailer', 'samples', 'sample', 'shorts', 'scenes', 'other', '@eadir']);

export const isIgnoredDir = (name: string) => name.startsWith('.') || EXTRAS_DIRS.has(name.toLowerCase());
export const isIgnoredFile = (base: string) => base.startsWith('.') || /^sample$|[-._ ](sample|trailer)$/i.test(base);

const JUNK = /\b(2160p|1080p|1080i|720p|576p|480p|4k|uhd|hdr10?|blu-?ray|bdrip|brrip|web-?dl|web-?rip|hdtv|dvdrip|dvdscr|remux|x26[45]|h\.?26[45]|hevc|xvid|divx|aac|ac3|eac3|dts(-?hd)?|atmos|truehd|10bit|proper|repack|extended|unrated|remastered|multi|imax)\b/i;

export interface ParsedName {
	title: string;
	year: number | null;
}

const tidy = (s: string) => s.replace(/[\s\-_([{]+$/g, '').replace(/^[\s\-_)\]}]+/g, '').replace(/\s+/g, ' ').trim();

/** "The.Matrix.1999.1080p" or "The Matrix (1999)" -> { title: "The Matrix", year: 1999 } */
export function parseTitle(raw: string): ParsedName {
	let name = raw.replace(/\[[^\]]*\]|\{[^}]*\}/g, ' ');
	// Dots and underscores are separators only in names without spaces.
	if (!name.trim().includes(' ')) name = name.replace(/[._]+/g, ' ');
	name = name.trim();

	let year: number | null = null;
	const bracketed = [...name.matchAll(/\(((?:19|20)\d{2})\)/g)].at(-1);
	if (bracketed && bracketed.index > 0) {
		year = Number(bracketed[1]);
		name = name.slice(0, bracketed.index);
	} else {
		// Take the last bare year that is not the whole start of the title ("2001 A Space Odyssey 1968").
		const bare = [...name.matchAll(/\b((?:19|20)\d{2})\b/g)].filter((m) => m.index > 0).at(-1);
		if (bare) {
			year = Number(bare[1]);
			name = name.slice(0, bare.index);
		}
	}
	const junk = JUNK.exec(name);
	if (junk && junk.index > 0) name = name.slice(0, junk.index);
	return { title: tidy(name) || tidy(raw) || raw, year };
}

export interface ParsedEpisode {
	season: number;
	episode: number;
	episodeEnd: number | null;
	title: string | null;
}

export function parseSeasonFolder(name: string): number | null {
	if (/^specials?$/i.test(name)) return 0;
	const m = /^(?:season|series|staffel|saison|temporada|s)[\s._-]*(\d{1,3})\b/i.exec(name);
	return m ? Number(m[1]) : null;
}

export function parseSeasonPack(folder: string): { name: string; season: number } | null {
	const m = /^(.+?)[\s._-]+(?:s|season[\s._-]*)(\d{1,2})(?:e\d+)*(?=$|[\s._\-[(])/i.exec(folder);
	return m ? { name: m[1], season: Number(m[2]) } : null;
}

const episodeTitle = (rest: string) => {
	let t = rest.replace(/\[[^\]]*\]/g, ' ');
	if (!t.trim().includes(' ')) t = t.replace(/[._]+/g, ' ');
	const junk = JUNK.exec(t);
	if (junk) t = t.slice(0, junk.index);
	return tidy(t) || null;
};

/** `folderSeason` is the season implied by the containing folder, if any. */
export function parseEpisode(name: string, folderSeason: number | null): ParsedEpisode | null {
	// "_" counts as a word character and would defeat the \b checks below.
	const base = name.replace(/_/g, ' ');
	const standard = /\bs(\d{1,3})[\s._-]*e(\d{1,4})((?:[\s._]*-?[\s._]*e\d{1,4}|-\d{1,4}(?!\d|p))*)/i.exec(base);
	const cross = standard ? null : /\b(\d{1,2})x(\d{2,3})(?:-(?:\d{1,2}x)?(\d{2,3}))?\b/i.exec(base);
	const match = standard ?? cross;
	if (match) {
		let end: number | null = null;
		if (standard) end = Number(standard[3].match(/\d+/g)?.at(-1) ?? NaN) || null;
		else if (cross![3]) end = Number(cross![3]);
		const episode = Number(match[2]);
		return {
			season: Number(match[1]),
			episode,
			episodeEnd: end && end > episode ? end : null,
			title: episodeTitle(base.slice(match.index + match[0].length))
		};
	}
	// "Episode 3", "E03", "03 - Title": only trustworthy inside a season folder or an obvious episode marker.
	const loose = /\b(?:episode|ep|e)[\s._-]*(\d{1,4})\b/i.exec(base) ?? (folderSeason !== null ? /^(\d{1,3})(?=$|[\s._-])/.exec(base) : null) ?? /\s-\s(\d{2,4})(?=$|[\s[(])/.exec(base);
	if (!loose) return null;
	return { season: folderSeason ?? 1, episode: Number(loose[1]), episodeEnd: null, title: episodeTitle(base.slice(loose.index + loose[0].length)) };
}

export const sortTitle = (title: string) => title.toLowerCase().replace(/^(the|a|an)\s+/, '').trim();

export const normalise = (title: string) =>
	title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const LANGUAGES: Record<string, string> = {
	en: 'eng', eng: 'eng', english: 'eng', hu: 'hun', hun: 'hun', hungarian: 'hun', de: 'ger', ger: 'ger', deu: 'ger', german: 'ger',
	fr: 'fre', fre: 'fre', fra: 'fre', french: 'fre', es: 'spa', spa: 'spa', spanish: 'spa', it: 'ita', ita: 'ita', italian: 'ita',
	pt: 'por', por: 'por', nl: 'dut', dut: 'dut', nld: 'dut', pl: 'pol', pol: 'pol', ru: 'rus', rus: 'rus', ja: 'jpn', jpn: 'jpn',
	ko: 'kor', kor: 'kor', zh: 'chi', chi: 'chi', zho: 'chi', sv: 'swe', swe: 'swe', no: 'nor', nor: 'nor', da: 'dan', dan: 'dan',
	sk: 'slo', slo: 'slo', slk: 'slo', hr: 'hrv', hrv: 'hrv', sl: 'slv', slv: 'slv', bg: 'bul', bul: 'bul', el: 'gre', gre: 'gre', ell: 'gre',
	he: 'heb', heb: 'heb', uk: 'ukr', ukr: 'ukr', sr: 'srp', srp: 'srp', bs: 'bos', bos: 'bos', mk: 'mac', mac: 'mac', mkd: 'mac', sq: 'alb', alb: 'alb', sqi: 'alb',
	et: 'est', est: 'est', lv: 'lav', lav: 'lav', lt: 'lit', lit: 'lit', is: 'ice', ice: 'ice', isl: 'ice', vi: 'vie', vie: 'vie', th: 'tha', tha: 'tha',
	id: 'ind', ind: 'ind', ms: 'may', may: 'may', msa: 'may', fa: 'per', per: 'per', fas: 'per', hi: 'hin', hin: 'hin', bn: 'ben', ben: 'ben',
	ta: 'tam', tam: 'tam', te: 'tel', tel: 'tel', ur: 'urd', urd: 'urd', ca: 'cat', cat: 'cat', eu: 'baq', baq: 'baq', eus: 'baq', gl: 'glg', glg: 'glg',
	ka: 'geo', geo: 'geo', kat: 'geo', az: 'aze', aze: 'aze', kk: 'kaz', kaz: 'kaz', mn: 'mon', mon: 'mon', sw: 'swa', swa: 'swa', tl: 'tgl', tgl: 'tgl', af: 'afr', afr: 'afr',
	fi: 'fin', fin: 'fin', cs: 'cze', cze: 'cze', ces: 'cze', ro: 'rum', rum: 'rum', ron: 'rum', tr: 'tur', tur: 'tur', ar: 'ara', ara: 'ara'
};

export const languageCode = (value: string | undefined) => (value ? (LANGUAGES[value.toLowerCase()] ?? value.toLowerCase()) : '');

/** "hun" -> "hu", as subtitle services expect. */
export const shortLanguage = (code: string) => Object.keys(LANGUAGES).find((k) => k.length === 2 && LANGUAGES[k] === code) ?? code;

/** Language and flags from the part of a subtitle name after the video name: ".en.forced" */
export function subtitleTags(suffix: string) {
	const parts = suffix.split(/[._\- ]+/).filter(Boolean);
	let language = '';
	let forced = false;
	let sdh = false;
	for (const part of parts) {
		const p = part.toLowerCase();
		if (p === 'forced') forced = true;
		else if (p === 'sdh' || p === 'cc' || p === 'hi') sdh = true;
		else if (LANGUAGES[p]) language = LANGUAGES[p];
	}
	return { language, forced, sdh };
}
