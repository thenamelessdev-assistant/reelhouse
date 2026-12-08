import { error, fail } from '@sveltejs/kit';
import { listLibraries } from '#lib/server/admin.ts';
import { createUser, listUsers, setPassword, validateCredentials, validatePassword } from '#lib/server/auth.ts';
import { get, run } from '#lib/server/db.ts';
import { leaveAll } from '#lib/server/livetv/stream.ts';
import { removeUserSessions } from '#lib/server/stream/hls.ts';

const admin = (locals: App.Locals) => {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
};

export const load = ({ locals }) => ({
	me: locals.user!.id,
	users: listUsers().map((u) => ({ id: u.id, username: u.username, isAdmin: u.isAdmin, libraryIds: u.storedLibraryIds, liveTv: u.storedLiveTv })),
	list: listLibraries().map((l) => ({ id: l.id, name: l.name }))
});

/** null = all libraries, including ones added later. */
const chosenLibraries = (form: FormData) => (form.has('all') ? null : form.getAll('library').map(Number));

export const actions = {
	create: async ({ locals, request }) => {
		admin(locals);
		const form = await request.formData();
		const username = String(form.get('username') ?? '').trim();
		const password = String(form.get('password') ?? '');
		const problem = validateCredentials(username, password);
		if (problem) return fail(400, { message: problem });
		if (get('SELECT 1 FROM users WHERE username = ?', username)) return fail(400, { message: 'That username is taken.' });
		await createUser(username, password, form.has('admin'), chosenLibraries(form), form.has('live_tv'));
		return { saved: `Created ${username}.` };
	},
	update: async ({ locals, request }) => {
		admin(locals);
		const form = await request.formData();
		const id = Number(form.get('id'));
		const libraries = chosenLibraries(form);
		const password = String(form.get('password') ?? '');
		if (password) {
			const problem = validatePassword(password);
			if (problem) return fail(400, { message: problem });
		}
		// You cannot demote yourself, so at least one admin always remains.
		const isAdmin = id === locals.user!.id || form.has('admin');
		run('UPDATE users SET is_admin = ?, library_ids = ?, live_tv = ? WHERE id = ?', isAdmin ? 1 : 0, libraries ? JSON.stringify(libraries) : null, form.has('live_tv') || id === locals.user!.id ? 1 : 0, id);
		if (password && id !== locals.user!.id) await setPassword(id, password);
		removeUserSessions(id);
		leaveAll(id);
		return { saved: 'User updated.' };
	},
	remove: async ({ locals, request }) => {
		admin(locals);
		const id = Number((await request.formData()).get('id'));
		if (id === locals.user!.id) return fail(400, { message: 'You cannot delete your own account.' });
		removeUserSessions(id);
		leaveAll(id);
		run('DELETE FROM users WHERE id = ?', id);
		return { saved: 'User deleted.' };
	}
};
