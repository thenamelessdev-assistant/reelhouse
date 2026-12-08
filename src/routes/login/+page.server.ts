import { fail, redirect } from '@sveltejs/kit';
import { authenticate, createSession, loginBlocked, recordLogin, SESSION_COOKIE, SESSION_DAYS, userCount } from '#lib/server/auth.ts';
import { sessionCookie } from '#lib/server/cookie.ts';

export const load = ({ locals }) => {
	if (userCount() === 0) redirect(303, '/setup');
	if (locals.user) redirect(303, '/');
};

export const actions = {
	default: async ({ request, cookies, url, getClientAddress }) => {
		const form = await request.formData();
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '').slice(0, 200);
		const key = `${getClientAddress()}|${username.toLowerCase()}`;
		if (loginBlocked(key)) return fail(429, { username, message: 'Too many attempts. Wait a few minutes.' });
		// Counted before the slow hash, so parallel guesses cannot slip past the limit.
		recordLogin(key, false);
		const user = await authenticate(username, password);
		if (user) recordLogin(key, true);
		if (!user) return fail(401, { username, message: 'Wrong username or password.' });
		cookies.set(SESSION_COOKIE, createSession(user.id), sessionCookie(url, SESSION_DAYS));
		redirect(303, '/');
	}
};
