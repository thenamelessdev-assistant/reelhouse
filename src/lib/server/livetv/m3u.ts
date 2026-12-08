// IPTV playlist parsing. Pure, covered by tests/unit/livetv.test.ts.

export interface Source {
	url: string;
	userAgent?: string;
	referrer?: string;
}

export interface ParsedChannel {
	key: string; // stable across refreshes, so favorites survive
	name: string;
	groups: string[];
	logo: string | null;
	notes: string[]; // e.g. "Geo-blocked", "Not 24/7"
	sources: Source[]; // the same channel may be listed with several links
}

const MAX_CHANNELS = 30_000;
const MAX_LINE = 8000;

// Anything else (file:, concat:, data:) must never reach ffmpeg.
export const isStreamUrl = (url: string) => /^https?:\/\/[^\s]+$/i.test(url) && URL.canParse(url);

const header = (value: string) => value.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

export function parseM3u(text: string): ParsedChannel[] {
	const channels = new Map<string, ParsedChannel>();
	let pending: Omit<ParsedChannel, 'key' | 'sources'> & { id: string } | null = null;
	let options: Omit<Source, 'url'> = {};

	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (!line || line.length > MAX_LINE) continue;
		if (line.startsWith('#EXTINF:')) {
			const attributes: Record<string, string> = {};
			let end = 0;
			for (const m of line.matchAll(/(?<![\w-])([\w-]+)="([^"]*)"/g)) {
				attributes[m[1].toLowerCase()] = m[2];
				end = m.index + m[0].length;
			}
			// The name follows the first comma after the attributes; quoted values may contain commas.
			const comma = line.indexOf(',', end);
			let name = comma >= 0 ? line.slice(comma + 1).trim() : '';
			const notes = [...name.matchAll(/\[([^\]]*)\]/g)].flatMap((m) => m[1].split(';').map((n) => n.trim()).filter(Boolean));
			name = name.replace(/\[[^\]]*\]/g, '').replace(/\(\d{3,4}[pi]\)/gi, '').replace(/\s+/g, ' ').trim() || attributes['tvg-name'] || 'Unnamed channel';
			const logo = attributes['tvg-logo'];
			pending = {
				id: attributes['tvg-id'] ?? '',
				name: name.slice(0, 200),
				groups: (attributes['group-title'] ?? '').split(';').map((g) => g.trim()).filter((g) => g && g !== 'Undefined'),
				logo: logo && isStreamUrl(logo) ? logo : null,
				notes
			};
			// Some lists put these on the #EXTINF line itself.
			options = {};
			if (attributes['http-user-agent']) options.userAgent = header(attributes['http-user-agent']);
			if (attributes['http-referrer']) options.referrer = header(attributes['http-referrer']);
		} else if (line.startsWith('#EXTVLCOPT:')) {
			const [option, ...rest] = line.slice('#EXTVLCOPT:'.length).split('=');
			if (option === 'http-user-agent') options.userAgent = header(rest.join('='));
			if (option === 'http-referrer') options.referrer = header(rest.join('='));
		} else if (line.startsWith('#EXTGRP:')) {
			if (pending && !pending.groups.length) pending.groups = [line.slice('#EXTGRP:'.length).trim()].filter(Boolean);
		} else if (!line.startsWith('#')) {
			if (pending && isStreamUrl(line)) {
				const { id, ...channel } = pending;
				// Providers reuse one tvg-id for HD/SD/4K entries, so the name is part of the identity.
				const key = `${id}|${channel.name}`.toLowerCase().slice(0, 300);
				const source: Source = { url: line, ...options };
				const existing = channels.get(key);
				if (existing) {
					if (existing.sources.length < 5 && !existing.sources.some((s) => s.url === line)) existing.sources.push(source);
				} else if (channels.size < MAX_CHANNELS) channels.set(key, { key, ...channel, sources: [source] });
			}
			pending = null;
			options = {};
		}
	}
	return [...channels.values()];
}
