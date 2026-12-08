import { libraries } from '#lib/server/library.ts';

export const load = ({ locals, url }) => ({
	user: locals.user ? { username: locals.user.username, isAdmin: locals.user.isAdmin } : null,
	libraries: locals.user ? libraries(locals.user) : [],
	path: url.pathname
});
