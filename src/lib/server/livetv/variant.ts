// Most channels offer several qualities. Handing ffmpeg the whole list makes it open every one
// of them (10+ seconds), so pick one up front.
import { fetchSafe } from '../metadata/http.ts';
import { isStreamUrl, type Source } from './m3u.ts';

export interface Variant {
	url: string;
	isHls?: boolean;
	audioUrl?: string; // set when the audio is a separate playlist
}

const attributes = (line: string) => Object.fromEntries([...line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map((m) => [m[1], m[2].replace(/^"|"$/g, '')]));

/** Best variant up to 1080p, preferring H.264 which needs no conversion. Null if this is not a variant list. */
export function pickVariant(text: string, base: string): Variant | null {
	const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
	const absolute = (uri: string) => {
		const url = URL.canParse(uri, base) ? new URL(uri, base).href : '';
		return isStreamUrl(url) ? url : null;
	};
	const found: { url: string; height: number; bandwidth: number; h264: boolean; group: string }[] = [];
	for (let i = 0; i < lines.length; i++) {
		if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
		const a = attributes(lines[i].slice('#EXT-X-STREAM-INF:'.length));
		const uri = lines.slice(i + 1).find((l) => !l.startsWith('#'));
		const url = uri ? absolute(uri) : null;
		if (url) found.push({ url, height: Number(a.RESOLUTION?.split('x')[1]) || 0, bandwidth: Number(a.BANDWIDTH) || 0, h264: !a.CODECS || /avc/.test(a.CODECS), group: a.AUDIO ?? '' });
	}
	const rank = (v: (typeof found)[number]) => [v.h264 ? 1 : 0, v.height <= 1080 ? 1 : 0, v.height <= 1080 ? v.height : -v.height, v.bandwidth];
	const best = found.sort((a, b) => {
		const [x, y] = [rank(a), rank(b)];
		return y.map((n, i) => n - x[i]).find((d) => d !== 0) ?? 0;
	})[0];
	if (!best) return null;
	const audios = lines
		.filter((l) => l.startsWith('#EXT-X-MEDIA:'))
		.map((l) => attributes(l.slice('#EXT-X-MEDIA:'.length)))
		.filter((a) => a.TYPE === 'AUDIO' && a['GROUP-ID'] === best.group && a.URI);
	const audio = audios.find((a) => a.DEFAULT === 'YES') ?? audios[0];
	const audioUrl = audio ? absolute(audio.URI) : null;
	return { url: best.url, ...(audioUrl ? { audioUrl } : {}) };
}

export async function resolveVariant(source: Source, signal?: AbortSignal): Promise<Source & Variant> {
	// Only playlists: fetching a raw stream first would use up a provider's single connection.
	if (!/\.m3u8?($|\?)/i.test(source.url)) return source;
	try {
		const headers: Record<string, string> = {};
		if (source.userAgent) headers['user-agent'] = source.userAgent;
		if (source.referrer) headers.referer = source.referrer;
		const response = await fetchSafe(source.url, headers, signal);
		if (!response.ok || !response.body) return source;
		let text = '';
		const decoder = new TextDecoder();
		for await (const chunk of response.body) {
			text += decoder.decode(chunk, { stream: true });
			// Leaving the loop cancels the download.
			if (!text.startsWith('#EXTM3U') || text.length > 1_000_000) return source;
		}
		return { ...source, isHls: true, ...pickVariant(text, response.url) };
	} catch {
		// ffmpeg gets its own chance, and reports the real failure.
		return source;
	}
}
