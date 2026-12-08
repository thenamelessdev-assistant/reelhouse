import { error } from '@sveltejs/kit';
import { setChannelFavorite } from '#lib/server/livetv/channels.ts';

export const POST = async ({ locals, request }) => {
	const body = await request.json().catch(() => null);
	if (!Number(body?.id) || typeof body.favorite !== 'boolean') error(400, 'Invalid request');
	setChannelFavorite(locals.user!, Number(body.id), body.favorite);
	return new Response(null, { status: 204 });
};
