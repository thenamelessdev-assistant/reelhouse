import { error } from '@sveltejs/kit';
import { getChannel } from '#lib/server/livetv/channels.ts';
import { LiveBusy, LiveError, LiveStopped, watch } from '#lib/server/livetv/stream.ts';

export const POST = async ({ locals, params, request }) => {
	// JSON only, so another site cannot start streams with a plain form.
	if (!request.headers.get('content-type')?.startsWith('application/json')) error(415, 'Invalid request');
	const body = await request.json().catch(() => null);
	const viewer = typeof body?.viewer === 'string' && /^[a-z0-9-]{8,40}$/.test(body.viewer) ? body.viewer : null;
	if (!viewer) error(400, 'Invalid request');
	const channel = getChannel(locals.user!, Number(params.id));
	if (!channel) error(404, 'Channel not found');
	try {
		return Response.json(await watch(locals.user!.id, channel, viewer));
	} catch (e) {
		if (e instanceof LiveStopped) error(410, e.message);
		if (e instanceof LiveBusy) error(503, e.message);
		if (e instanceof LiveError) error(502, e.message);
		throw e;
	}
};
