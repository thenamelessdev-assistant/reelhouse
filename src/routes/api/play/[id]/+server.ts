import { error } from '@sveltejs/kit';
import { PlaybackError, startPlayback } from '#lib/server/playback.ts';

export const POST = async ({ locals, params, request }) => {
	const body = await request.json().catch(() => null);
	if (!body) error(400, 'Invalid request');
	try {
		return Response.json(await startPlayback(locals.user!, Number(params.id), body));
	} catch (e) {
		if (e instanceof PlaybackError) error(422, e.message);
		throw e;
	}
};
