import { browseChannels, channelCount, channelGroups, CHANNELS_PER_PAGE } from '#lib/server/livetv/channels.ts';

export const load = ({ locals, url }) => {
	const query = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	const group = url.searchParams.get('group') ?? '';
	const favorites = url.searchParams.get('favorites') === '1';
	const page = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1);
	const result = browseChannels(locals.user!, { query, group, favorites, page });
	return { ...result, query, group, favorites, page, pages: Math.max(1, Math.ceil(result.total / CHANNELS_PER_PAGE)), groups: channelGroups(), loaded: channelCount() };
};
