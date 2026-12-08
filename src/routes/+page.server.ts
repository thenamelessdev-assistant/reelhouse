import { continueWatching, favorites, featured, latest, libraries, nextUp } from '#lib/server/library.ts';

export const load = ({ locals }) => {
	const user = locals.user!;
	const shelves = libraries(user).map((l) => ({ id: l.id, name: l.name, items: latest(user, l.id, l.kind) }));
	return {
		hero: featured(user),
		resume: continueWatching(user),
		next: nextUp(user),
		favorites: favorites(user),
		shelves
	};
};
