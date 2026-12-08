import path from 'node:path';
import { error } from '@sveltejs/kit';
import { getFile } from '#lib/server/library.ts';
import { serveFile } from '#lib/server/serve.ts';

export const GET = ({ locals, params, request, url }) => {
	const file = getFile(locals.user!, Number(params.id));
	if (!file) error(404, 'Not found');
	const headers: Record<string, string> = { 'cache-control': 'private, max-age=0' };
	if (url.searchParams.has('download')) headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(file.path))}`;
	return serveFile(file.path, request, headers);
};
