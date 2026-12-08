import { leave } from '#lib/server/livetv/stream.ts';

// POST because navigator.sendBeacon can only POST.
export const POST = ({ locals, params }) => {
	leave(locals.user!.id, params.viewer);
	return new Response(null, { status: 204 });
};
