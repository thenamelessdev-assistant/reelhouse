import { error } from '@sveltejs/kit';
import { saveProgress } from '#lib/server/library.ts';

export const POST = async ({ locals, request }) => {
	const body = await request.json().catch(() => null);
	if (!body) error(400, 'Invalid request');
	saveProgress(locals.user!, Number(body.itemId), Number(body.position));
	return new Response(null, { status: 204 });
};
