import { libraries } from '#lib/server/library.ts';
import { canWatchLive } from '#lib/server/livetv/channels.ts';

export const load = ({ locals, url }) => ({
	user: locals.user ? { username: locals.user.username, isAdmin: locals.user.isAdmin } : null,
	libraries: locals.user ? libraries(locals.user) : [],
	liveTv: canWatchLive(locals.user),
	path: url.pathname
});
