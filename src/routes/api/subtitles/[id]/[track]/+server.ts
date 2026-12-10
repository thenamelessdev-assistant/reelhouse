import { error } from '@sveltejs/kit';
import { getFile } from '#lib/server/library.ts';
import { log } from '#lib/server/log.ts';
import type { MediaInfo } from '#lib/server/probe.ts';
import { serveFile } from '#lib/server/serve.ts';
import { listSubtitles, toVtt } from '#lib/server/stream/subtitles.ts';

export const GET = async ({ locals, params, request }) => {
	const file = getFile(locals.user!, Number(params.id));
	if (!file?.info) error(404, 'Not found');
	const track = (await listSubtitles(file.path, JSON.parse(file.info) as MediaInfo, file.id)).find((s) => s.id === params.track && !s.image);
	if (!track) error(404, 'Not found');
	try {
		return serveFile(await toVtt(file.path, track), request, { 'cache-control': 'private, max-age=3600' });
	} catch (e) {
		log.warn(`Subtitle conversion failed: ${(e as Error).message}`);
		error(500, 'Subtitle could not be converted');
	}
};
