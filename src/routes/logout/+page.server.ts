import { redirect } from '@sveltejs/kit';
import { deleteSession, SESSION_COOKIE } from '#lib/server/auth.ts';
import { leaveAll } from '#lib/server/livetv/stream.ts';
import { removeUserSessions } from '#lib/server/stream/hls.ts';

export const load = () => redirect(303, '/');

export const actions = {
	default: ({ cookies, locals }) => {
		const token = cookies.get(SESSION_COOKIE);
		if (token) deleteSession(token);
		if (locals.user) {
			removeUserSessions(locals.user.id);
			leaveAll(locals.user.id);
		}
		cookies.delete(SESSION_COOKIE, { path: '/' });
		redirect(303, '/login');
	}
};
