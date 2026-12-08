import { error } from '@sveltejs/kit';
import { all, get } from '#lib/server/db.ts';
import { liveSessions, stopLive } from '#lib/server/livetv/stream.ts';
import { markAllPending } from '#lib/server/metadata/index.ts';
import { scan, status } from '#lib/server/scanner.ts';
import { activeSessions, removeSession } from '#lib/server/stream/hls.ts';

// The hook already guards /admin; actions check again so they stay safe if routing changes.
const admin = (locals: App.Locals) => {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
};

export const load = () => {
	const count = (kind: string) => get<{ n: number }>('SELECT COUNT(*) AS n FROM items WHERE kind = ?', kind)!.n;
	const users = new Map(all<{ id: number; username: string }>('SELECT id, username FROM users').map((u) => [u.id, u.username]));
	return {
		counts: { Movies: count('movie'), Series: count('series'), Episodes: count('episode') },
		size: get<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM files')!.n,
		streams: activeSessions().map((s) => ({ ...s, user: users.get(s.userId) ?? '?' })),
		live: liveSessions().map((s) => ({ id: s.id, name: s.name, transcoding: s.transcoding, viewers: [...new Set(s.viewers.map((v) => users.get(v) ?? '?'))].join(', ') })),
		unmatched: all<{ id: number; title: string; year: number | null }>("SELECT id, title, year FROM items WHERE kind IN ('movie', 'series') AND match_status = 'unmatched' ORDER BY title LIMIT 50"),
		broken: all<{ path: string }>('SELECT path FROM files WHERE info IS NULL LIMIT 50').map((f) => f.path),
		scanning: status.running
	};
};

export const actions = {
	scan: ({ locals }) => {
		admin(locals);
		void scan();
		return { message: 'Scan started.' };
	},
	refresh: ({ locals }) => {
		admin(locals);
		markAllPending();
		void scan();
		return { message: 'Refreshing all metadata. This can take a while.' };
	},
	stop: async ({ locals, request }) => {
		admin(locals);
		const id = String((await request.formData()).get('id'));
		removeSession(id);
		stopLive(id || 'none');
		return { message: 'Stream stopped.' };
	}
};
