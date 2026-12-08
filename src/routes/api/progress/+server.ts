import { error } from '@sveltejs/kit';
import { saveProgress } from '#lib/server/library.ts';
import { getSession } from '#lib/server/stream/hls.ts';

export const POST = async ({ locals, request }) => {
	const body = await request.json().catch(() => null);
	if (!body) error(400, 'Invalid request');
	saveProgress(locals.user!, Number(body.itemId), Number(body.position));
	// Keeps a paused stream from being cleaned up while the player is still open.
	const session = typeof body.sessionId === 'string' ? getSession(body.sessionId, locals.user!.id) : undefined;
	if (session) session.lastAccess = Date.now();
	return new Response(null, { status: 204 });
};
