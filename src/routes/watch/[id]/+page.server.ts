import { error } from '@sveltejs/kit';
import { getRow } from '#lib/server/library.ts';

export const load = ({ locals, params, url }) => {
	const row = getRow(locals.user!, Number(params.id));
	if (!row || (row.kind !== 'movie' && row.kind !== 'episode')) error(404, 'Not found');
	return { id: row.id, fromStart: url.searchParams.get('start') === '0' };
};
