import { error } from '@sveltejs/kit';
import { serveFile } from '#lib/server/serve.ts';
import { Busy, getSession } from '#lib/server/stream/hls.ts';

export const GET = async ({ locals, params, request }) => {
	const session = getSession(params.session, locals.user!.id);
	if (!session) error(404, 'This stream has ended');
	const headers = { 'cache-control': 'no-store' };
	if (params.file === 'index.m3u8') return new Response(session.playlist(), { headers: { ...headers, 'content-type': 'application/vnd.apple.mpegurl' } });
	const match = /^(\d{1,6})\.ts$/.exec(params.file);
	if (!match) error(404, 'Not found');
	try {
		const file = await session.segment(Number(match[1]));
		if (!file) error(500, 'The video could not be converted');
		return serveFile(file, request, headers);
	} catch (e) {
		if (e instanceof Busy) error(503, e.message);
		throw e;
	}
};
