import { error } from '@sveltejs/kit';
import { setFavorite, setWatched } from '#lib/server/library.ts';

export const POST = async ({ locals, request }) => {
	const body = await request.json().catch(() => null);
	const id = Number(body?.itemId);
	if (!id) error(400, 'Invalid request');
	if (typeof body.watched === 'boolean') setWatched(locals.user!, id, body.watched);
	if (typeof body.favorite === 'boolean') setFavorite(locals.user!, id, body.favorite);
	return new Response(null, { status: 204 });
};
