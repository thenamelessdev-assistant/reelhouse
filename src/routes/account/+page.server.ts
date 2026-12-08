import { fail } from '@sveltejs/kit';
import { checkPassword, createSession, SESSION_COOKIE, SESSION_DAYS, setPassword, validatePassword } from '#lib/server/auth.ts';
import { sessionCookie } from '#lib/server/cookie.ts';
import { run } from '#lib/server/db.ts';

export const load = ({ locals }) => ({ prefs: locals.user! });

export const actions = {
	preferences: async ({ locals, request }) => {
		const form = await request.formData();
		const language = (name: string) => String(form.get(name) ?? '').trim().toLowerCase().slice(0, 3);
		run('UPDATE users SET audio_language = ?, subtitle_language = ?, autoplay = ? WHERE id = ?', language('audio'), language('subtitle'), form.has('autoplay') ? 1 : 0, locals.user!.id);
		return { saved: 'Preferences saved.' };
	},
	password: async ({ locals, request, cookies, url }) => {
		const form = await request.formData();
		const next = String(form.get('next') ?? '');
		if (!(await checkPassword(locals.user!.id, String(form.get('current') ?? '').slice(0, 200)))) return fail(400, { message: 'Current password is wrong.' });
		const problem = validatePassword(next);
		if (problem) return fail(400, { message: problem });
		// Signs out every device, then signs this one back in.
		await setPassword(locals.user!.id, next);
		cookies.set(SESSION_COOKIE, createSession(locals.user!.id), sessionCookie(url, SESSION_DAYS));
		return { saved: 'Password changed. Other devices were signed out.' };
	}
};
