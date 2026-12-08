import path from 'node:path';
import { fail, redirect } from '@sveltejs/kit';
import { addLibrary, listLibraries } from '#lib/server/admin.ts';
import { createFirstAdmin, createSession, SESSION_COOKIE, SESSION_DAYS, userCount, validateCredentials } from '#lib/server/auth.ts';
import { config } from '#lib/server/config.ts';
import { sessionCookie } from '#lib/server/cookie.ts';
import { getSetting, setSetting } from '#lib/server/db.ts';
import { defaultCountry, parseCountries, refreshChannels } from '#lib/server/livetv/channels.ts';
import { tmdb } from '#lib/server/metadata/tmdb.ts';

export const load = ({ locals }) => {
	const hasUsers = userCount() > 0;
	if (hasUsers && (!locals.user?.isAdmin || getSetting('setup_done') === '1')) redirect(303, '/');
	return {
		step: hasUsers ? 2 : 1,
		country: defaultCountry(),
		movies: path.join(config.mediaDir, 'movies'),
		shows: path.join(config.mediaDir, 'shows')
	};
};

export const actions = {
	account: async ({ request, cookies, url }) => {
		const form = await request.formData();
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '');
		const problem = validateCredentials(username, password) ?? (password !== form.get('confirm') ? 'The passwords do not match.' : null);
		if (problem) return fail(400, { username, message: problem });
		const id = await createFirstAdmin(username, password);
		if (id === null) redirect(303, '/login');
		cookies.set(SESSION_COOKIE, createSession(id), sessionCookie(url, SESSION_DAYS));
		redirect(303, '/setup');
	},
	library: async ({ request, locals }) => {
		if (!locals.user?.isAdmin || getSetting('setup_done') === '1') redirect(303, '/');
		const form = await request.formData();
		const key = String(form.get('tmdb') ?? '').trim();
		if (key) {
			try {
				await tmdb(key).search('movie', 'Alien', 1979);
				setSetting('tmdb_key', key);
			} catch (e) {
				return fail(400, { message: `TMDB did not accept that key: ${(e as Error).message}` });
			}
		}
		setSetting('online_metadata', form.has('online') ? '1' : '0');
		const countries = parseCountries(String(form.get('countries') ?? ''));
		if (form.has('livetv') && !countries) return fail(400, { message: 'Live TV: enter two-letter country codes, like us or hu.' });
		setSetting('livetv_enabled', form.has('livetv') ? '1' : '0');
		if (countries) setSetting('livetv_countries', countries.join(', '));
		for (const [kind, label] of [['movies', 'Movies'], ['shows', 'TV Shows']] as const) {
			const folder = String(form.get(`${kind}_path`) ?? '').trim();
			if (!form.has(kind) || listLibraries().some((l) => l.path === path.resolve(folder))) continue;
			const problem = await addLibrary(label, kind, folder, path.resolve(folder).startsWith(config.mediaDir + path.sep));
			if (problem) return fail(400, { message: `${label}: ${problem}` });
		}
		setSetting('setup_done', '1');
		// Runs in the background; setup does not wait for the download.
		if (form.has('livetv')) void refreshChannels();
		redirect(303, '/');
	}
};
