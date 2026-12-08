import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

const TYPES: Record<string, string> = {
	mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', ts: 'video/mp2t',
	jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', vtt: 'text/vtt; charset=utf-8'
};

export const contentType = (file: string) => TYPES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';

/** Parses a single "bytes=a-b" range. null = send everything, false = unsatisfiable. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null | false {
	const match = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null;
	if (!match || (!match[1] && !match[2])) return null;
	let start: number;
	let end = size - 1;
	if (!match[1]) start = Math.max(0, size - Number(match[2]));
	else {
		start = Number(match[1]);
		if (match[2]) end = Math.min(end, Number(match[2]));
	}
	return start > end || start >= size ? false : { start, end };
}

export async function serveFile(file: string, request: Request, headers: Record<string, string> = {}): Promise<Response> {
	let size: number;
	try {
		const info = await stat(file);
		if (!info.isFile()) return new Response('Not found', { status: 404 });
		size = info.size;
	} catch {
		return new Response('Not found', { status: 404 });
	}
	const out = new Headers({ 'content-type': contentType(file), 'accept-ranges': 'bytes', ...headers });
	const range = parseRange(request.headers.get('range'), size);
	if (range === false) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
	const { start, end } = range ?? { start: 0, end: size - 1 };
	if (range) out.set('content-range', `bytes ${start}-${end}/${size}`);
	out.set('content-length', String(size ? end - start + 1 : 0));
	const body = request.method === 'HEAD' || !size ? null : (Readable.toWeb(createReadStream(file, { start, end, highWaterMark: 1024 * 1024 })) as ReadableStream);
	return new Response(body, { status: range ? 206 : 200, headers: out });
}
