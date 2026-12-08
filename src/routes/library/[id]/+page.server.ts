import { error } from '@sveltejs/kit';
import { browse, genres, libraries, PAGE_SIZE, SORTS } from '#lib/server/library.ts';

export const load = ({ locals, params, url }) => {
	const user = locals.user!;
	const library = libraries(user).find((l) => l.id === Number(params.id));
	if (!library) error(404, 'Library not found');
	const requested = url.searchParams.get('sort') ?? 'title';
	const sort = (Object.hasOwn(SORTS, requested) ? requested : 'title') as keyof typeof SORTS;
	const genre = url.searchParams.get('genre') ?? '';
	const filter = url.searchParams.get('filter') ?? '';
	const page = Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1);
	const result = browse(user, library.id, { sort, genre, filter, page });
	return { library, ...result, sort, genre, filter, page, pages: Math.max(1, Math.ceil(result.total / PAGE_SIZE)), genres: genres(user, library.id) };
};
