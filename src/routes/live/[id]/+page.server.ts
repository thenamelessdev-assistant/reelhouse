import { error } from '@sveltejs/kit';
import { adjacentChannels, getChannel } from '#lib/server/livetv/channels.ts';

export const load = ({ locals, params }) => {
	const channel = getChannel(locals.user!, Number(params.id));
	if (!channel) error(404, 'Channel not found');
	// The stream addresses stay on the server.
	return { channel: { id: channel.id, name: channel.name, groups: channel.groups, notes: channel.notes }, ...adjacentChannels(locals.user!, channel.id) };
};
