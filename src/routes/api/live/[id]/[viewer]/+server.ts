import { leave } from '#lib/server/livetv/stream.ts';

// Here [id] is the stream session. POST because navigator.sendBeacon can only POST.
export const POST = ({ locals, params }) => {
	leave(params.id, params.viewer, locals.user!.id);
	return new Response(null, { status: 204 });
};
