import { error } from '@sveltejs/kit';
import { liveFile } from '#lib/server/livetv/stream.ts';
import { serveFile } from '#lib/server/serve.ts';

export const GET = async ({ locals, params, request }) => {
	const file = await liveFile(params.session, params.viewer, locals.user!.id, params.file);
	if (file === 'stopped') error(410, 'Playback was stopped by the server');
	if (!file) error(404, 'This stream has ended');
	const headers: Record<string, string> = { 'cache-control': 'no-store' };
	if (params.file === 'index.m3u8') headers['content-type'] = 'application/vnd.apple.mpegurl';
	return serveFile(file, request, headers);
};
