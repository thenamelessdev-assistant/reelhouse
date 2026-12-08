import { searchLibrary } from '#lib/server/library.ts';

export const load = ({ locals, url }) => {
	const query = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
	return { query, results: query ? searchLibrary(locals.user!, query) : [] };
};
