import { error, fail } from '@sveltejs/kit';
import { addLibrary, listLibraries, mediaFolders, removeLibrary } from '#lib/server/admin.ts';
import { scan } from '#lib/server/scanner.ts';

const admin = (locals: App.Locals) => {
	if (!locals.user?.isAdmin) error(403, 'Forbidden');
};

export const load = async () => ({ list: listLibraries(), folders: await mediaFolders() });

export const actions = {
	add: async ({ locals, request }) => {
		admin(locals);
		const form = await request.formData();
		const problem = await addLibrary(String(form.get('name') ?? ''), String(form.get('kind')), String(form.get('path') ?? ''));
		return problem ? fail(400, { message: problem }) : { saved: 'Library added. Scanning now.' };
	},
	remove: async ({ locals, request }) => {
		admin(locals);
		removeLibrary(Number((await request.formData()).get('id')));
		return { saved: 'Library removed. Your files were not touched.' };
	},
	scan: async ({ locals, request }) => {
		admin(locals);
		void scan(Number((await request.formData()).get('id')));
		return { saved: 'Scan started.' };
	}
};
