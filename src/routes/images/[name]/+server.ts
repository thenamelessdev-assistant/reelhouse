import path from 'node:path';
import { error } from '@sveltejs/kit';
import { imageDir } from '#lib/server/images.ts';
import { serveFile } from '#lib/server/serve.ts';

export const GET = ({ params, request }) => {
	// Names are content hashes; anything else (including "..") is rejected.
	if (!/^[0-9a-f]{32}\.(jpg|png|webp)$/.test(params.name)) error(404, 'Not found');
	return serveFile(path.join(imageDir(), params.name), request, { 'cache-control': 'private, max-age=31536000, immutable' });
};
