import { error, fail } from '@sveltejs/kit';
import { getSetting, setSetting } from '#lib/server/db.ts';
import { shortLanguage } from '#lib/server/parse.ts';
import { autoEnabled, fetchMissingSubtitles, parseLanguages, providerStatus, resetSearches, wantedLanguages } from '#lib/server/subtitles/fetch.ts';

const admin = (locals: App.Locals) => {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
};

export const load = ({ locals }) => {
	admin(locals);
	return {
		auto: autoEnabled(),
		languages: wantedLanguages().map(shortLanguage).join(', '),
		// Secrets are never sent back to the browser.
		hasKey: !!getSetting('opensubtitles_key'),
		envKey: !!process.env.OPENSUBTITLES_API_KEY,
		username: getSetting('opensubtitles_user'),
		hasPassword: !!getSetting('opensubtitles_password'),
		...providerStatus()
	};
};

export const actions = {
	save: async ({ locals, request }) => {
		admin(locals);
		const form = await request.formData();
		const languages = parseLanguages(String(form.get('languages') ?? ''));
		if (!languages) return fail(400, { message: 'Enter up to six language codes, like en, hu.' });
		const key = String(form.get('key') ?? '').trim();
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '');
		setSetting('subtitles_auto', form.has('auto') ? '1' : '0');
		setSetting('subtitle_languages', languages.map(shortLanguage).join(', '));
		if (key) setSetting('opensubtitles_key', key);
		if (password) setSetting('opensubtitles_password', password);
		setSetting('opensubtitles_user', username);
		if (form.has('forget')) for (const name of ['opensubtitles_key', 'opensubtitles_user', 'opensubtitles_password']) setSetting(name, '');
		resetSearches();
		void fetchMissingSubtitles();
		return { saved: form.has('auto') ? 'Saved. Looking for missing subtitles now.' : 'Saved. Automatic fetching is off.' };
	}
};
