import { mkdirSync } from 'node:fs';
import path from 'node:path';

const dir = (value: string | undefined, fallback: string) => path.resolve(value || fallback);

export const config = {
	configDir: dir(process.env.CONFIG_DIR, 'dev-data/config'),
	cacheDir: dir(process.env.CACHE_DIR, 'dev-data/cache'),
	mediaDir: dir(process.env.MEDIA_DIR, 'dev-data/media'),
	ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
	ffprobe: process.env.FFPROBE_PATH || 'ffprobe',
	// Overridable so tests can point at a local stub.
	tmdbUrl: process.env.TMDB_URL || 'https://api.themoviedb.org/3',
	tmdbImageUrl: process.env.TMDB_IMAGE_URL || 'https://image.tmdb.org/t/p',
	tvmazeUrl: process.env.TVMAZE_URL || 'https://api.tvmaze.com',
	iptvUrl: process.env.IPTV_URL || 'https://iptv-org.github.io/iptv',
	opensubtitlesUrl: process.env.OPENSUBTITLES_URL || 'https://api.opensubtitles.com/api/v1',
	gestdownUrl: process.env.GESTDOWN_URL || 'https://api.gestdown.info',
	wikipediaUrl: process.env.WIKIPEDIA_URL || 'https://en.wikipedia.org'
};

export function ensureDir(p: string) {
	mkdirSync(p, { recursive: true });
	return p;
}
