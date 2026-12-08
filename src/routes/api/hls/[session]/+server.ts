import { getSession, removeSession } from '#lib/server/stream/hls.ts';

// POST as well as DELETE because navigator.sendBeacon can only POST.
const stop = ({ locals, params }: { locals: App.Locals; params: { session: string } }) => {
	if (getSession(params.session, locals.user!.id)) removeSession(params.session);
	return new Response(null, { status: 204 });
};

export const DELETE = stop;
export const POST = stop;
