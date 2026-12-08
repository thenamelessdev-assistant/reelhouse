import { error, fail } from '@sveltejs/kit';
import { getSetting, setSetting } from '#lib/server/db.ts';
import { channelCount, liveEnabled, parseCountries, refreshChannels, sourceSettings } from '#lib/server/livetv/channels.ts';
import { isStreamUrl } from '#lib/server/livetv/m3u.ts';
import { stopLive } from '#lib/server/livetv/stream.ts';

const admin = (locals: App.Locals) => {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
};

export const load = ({ locals }) => {
	admin(locals);
	const { source, countries, url } = sourceSettings();
	return {
		enabled: liveEnabled(),
		source,
		countries,
		// The address may carry a provider password, so it is not sent back.
		hasUrl: !!url,
		maxChannels: Number(getSetting('max_channels', '4')),
		count: channelCount(),
		checked: Number(getSetting('livetv_checked', '0')),
		problem: getSetting('livetv_error')
	};
};

export const actions = {
	save: async ({ locals, request }) => {
		admin(locals);
		const form = await request.formData();
		const source = form.get('source') === 'url' ? 'url' : 'iptv-org';
		const countries = parseCountries(String(form.get('countries') ?? ''));
		const url = String(form.get('url') ?? '').trim();
		if (source === 'iptv-org' && !countries) return fail(400, { message: 'Enter two-letter country codes, like us or hu, or "all".' });
		if (url && !isStreamUrl(url)) return fail(400, { message: 'The playlist address must start with http:// or https://.' });
		if (source === 'url' && !url && !sourceSettings().url) return fail(400, { message: 'Enter the address of your M3U playlist.' });
		const enabled = form.has('enabled');
		setSetting('livetv_enabled', enabled ? '1' : '0');
		setSetting('livetv_source', source);
		if (countries) setSetting('livetv_countries', countries.join(', '));
		if (url) setSetting('livetv_url', url);
		setSetting('max_channels', String(Math.min(32, Math.max(1, Math.floor(Number(form.get('max_channels'))) || 4))));
		if (!enabled) {
			stopLive();
			return { saved: 'Saved. Live TV is off.' };
		}
		await refreshChannels();
		const problem = getSetting('livetv_error');
		return problem ? fail(502, { message: `Saved, but the list could not be loaded: ${problem}` }) : { saved: `Saved. ${channelCount()} channels loaded.` };
	}
};
