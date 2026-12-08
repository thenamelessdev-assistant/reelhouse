import { error, fail } from '@sveltejs/kit';
import { getSetting, setSetting } from '#lib/server/db.ts';
import { markAllPending } from '#lib/server/metadata/index.ts';
import { tmdb } from '#lib/server/metadata/tmdb.ts';
import { scan } from '#lib/server/scanner.ts';

export const load = () => ({
	// The key itself is never sent back to the browser.
	hasKey: !!getSetting('tmdb_key'),
	envKey: !!process.env.TMDB_API_KEY,
	online: getSetting('online_metadata', '1') === '1',
	language: getSetting('metadata_language', 'en-US'),
	hwaccel: getSetting('hwaccel', 'none'),
	maxTranscodes: Number(getSetting('max_transcodes', '2')),
	scanHours: Number(getSetting('scan_hours', '6'))
});

const bounded = (value: FormDataEntryValue | null, min: number, max: number, fallback: number) => {
	const n = Math.floor(Number(value));
	return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export const actions = {
	default: async ({ locals, request }) => {
		if (!locals.user?.isAdmin) error(403, 'Forbidden');
		const form = await request.formData();
		const key = String(form.get('tmdb') ?? '').trim();
		const language = String(form.get('language') ?? '').trim() || 'en-US';
		if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(language)) return fail(400, { message: 'Language must look like en-US or hu-HU.' });
		if (key) {
			try {
				await tmdb(key).search('movie', 'Alien', 1979);
			} catch (e) {
				return fail(400, { message: `TMDB did not accept that key: ${(e as Error).message}` });
			}
		}
		const online = form.has('online') ? '1' : '0';
		// New sources or language mean existing titles should be looked up again.
		const refetch = !!key || language !== getSetting('metadata_language', 'en-US') || (online === '1' && getSetting('online_metadata', '1') === '0');
		if (key) setSetting('tmdb_key', key);
		if (form.has('remove_key')) setSetting('tmdb_key', '');
		setSetting('online_metadata', online);
		setSetting('metadata_language', language);
		const accel = String(form.get('hwaccel'));
		setSetting('hwaccel', ['vaapi', 'nvenc'].includes(accel) ? accel : 'none');
		setSetting('max_transcodes', String(bounded(form.get('max_transcodes'), 1, 16, 2)));
		setSetting('scan_hours', String(bounded(form.get('scan_hours'), 0, 168, 6)));
		if (refetch) {
			markAllPending();
			void scan();
		}
		return { saved: refetch ? 'Saved. Refreshing metadata now.' : 'Saved.' };
	}
};
