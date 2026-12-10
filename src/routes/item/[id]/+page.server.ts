import { error, fail, redirect } from '@sveltejs/kit';
import { children, details, episodeToPlay, itemFiles, neighbours, getRow } from '#lib/server/library.ts';
import { refreshItem, search } from '#lib/server/metadata/index.ts';
import type { ProviderId } from '#lib/server/metadata/types.ts';
import type { MediaInfo } from '#lib/server/probe.ts';
import { downloadedFor, downloadSubtitle, parseLanguages, removeSubtitle, searchSubtitles, wantedLanguages } from '#lib/server/subtitles/fetch.ts';
import { shortLanguage } from '#lib/server/parse.ts';

export const load = ({ locals, params }) => {
	const user = locals.user!;
	const item = details(user, Number(params.id));
	if (!item) error(404, 'Not found');
	const playable = item.kind === 'movie' || item.kind === 'episode';
	const files = playable
		? itemFiles(user, item.id).map((f) => {
				const info = f.info ? (JSON.parse(f.info) as MediaInfo) : null;
				return {
					id: f.id,
					// Full server paths are only for administrators.
					name: user.isAdmin ? f.path : f.path.split('/').at(-1)!,
					size: f.size,
					video: info?.video ? `${info.video.width}×${info.video.height} ${info.video.codec.toUpperCase()}${info.video.hdr ? ' HDR' : ''}` : 'Unreadable',
					audio: info?.audio.map((a) => `${a.language.toUpperCase() || '?'} ${a.codec} ${a.channels}ch`).join(', ') ?? '',
					subtitles: info?.subtitles.map((s) => s.language.toUpperCase() || '?').join(', ') ?? '',
					downloaded: user.isAdmin ? downloadedFor(f.id) : []
				};
			})
		: [];
	const row = item.kind === 'episode' ? getRow(user, item.id)! : null;
	return {
		item,
		files,
		subtitleLanguage: shortLanguage(wantedLanguages()[0]),
		play: playable ? { id: item.id, code: '', resume: item.position > 0 } : episodeToPlay(user, item.id),
		seasons: item.kind === 'series' ? children(user, item.id) : [],
		episodes: item.kind === 'season' ? children(user, item.id, true) : [],
		neighbours: row ? neighbours(user, row) : null
	};
};

function adminItem(locals: App.Locals, id: string) {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
	const item = details(locals.user, Number(id));
	if (!item || (item.kind !== 'movie' && item.kind !== 'series')) error(404, 'Not found');
	return item as typeof item & { kind: 'movie' | 'series' };
}

/** A file that belongs to this title, for an administrator. */
function adminFile(locals: App.Locals, itemId: string, fileId: unknown) {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
	const file = itemFiles(locals.user, Number(itemId)).find((f) => f.id === Number(fileId));
	if (!file) error(404, 'Not found');
	return file.id;
}

export const actions = {
	findSubtitles: async ({ locals, params, request }) => {
		const form = await request.formData();
		const fileId = adminFile(locals, params.id, form.get('file'));
		const language = parseLanguages(String(form.get('language') ?? ''))?.[0];
		if (!language) return fail(400, { subtitleMessage: 'Enter a language code, like en or hu.' });
		try {
			return { subtitles: await searchSubtitles(fileId, language), fileId, language };
		} catch (e) {
			return fail(502, { subtitleMessage: (e as Error).message });
		}
	},
	downloadSubtitle: async ({ locals, params, request }) => {
		const form = await request.formData();
		const fileId = adminFile(locals, params.id, form.get('file'));
		const language = parseLanguages(String(form.get('language') ?? ''))?.[0];
		if (!language) return fail(400, { subtitleMessage: 'Invalid choice.' });
		try {
			await downloadSubtitle(fileId, language, String(form.get('provider')), String(form.get('id')));
		} catch (e) {
			return fail(502, { subtitleMessage: (e as Error).message });
		}
		return { subtitleMessage: 'Subtitle added. It is in the player’s subtitle menu.' };
	},
	removeSubtitle: async ({ locals, params, request }) => {
		const form = await request.formData();
		const fileId = adminFile(locals, params.id, form.get('file'));
		const id = Number(form.get('subtitle'));
		if (downloadedFor(fileId).some((s) => s.id === id)) removeSubtitle(id);
		return { subtitleMessage: 'Subtitle removed.' };
	},
	search: async ({ locals, params, request }) => {
		const item = adminItem(locals, params.id);
		const form = await request.formData();
		const title = String(form.get('title') ?? '').trim();
		const year = Number(form.get('year')) || null;
		if (!title) return fail(400, { message: 'Enter a title.' });
		try {
			return { results: await search(item.kind, title, year) };
		} catch (e) {
			return fail(502, { message: `Search failed: ${(e as Error).message}` });
		}
	},
	identify: async ({ locals, params, request }) => {
		const item = adminItem(locals, params.id);
		const form = await request.formData();
		const provider = String(form.get('provider')) as ProviderId;
		const id = String(form.get('id') ?? '');
		if (!['tmdb', 'tvmaze', 'wikipedia'].includes(provider) || !id) return fail(400, { message: 'Invalid choice.' });
		try {
			await refreshItem(item.id, { provider, id });
		} catch (e) {
			return fail(502, { message: (e as Error).message });
		}
		redirect(303, `/item/${item.id}`);
	},
	refresh: async ({ locals, params }) => {
		const item = adminItem(locals, params.id);
		try {
			await refreshItem(item.id);
		} catch (e) {
			return fail(502, { message: `Refresh failed: ${(e as Error).message}` });
		}
		return { message: 'Metadata refreshed.' };
	}
};
