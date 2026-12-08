import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.ts';
import { all, run, transaction } from './db.ts';
import { scan, watchLibraries, type Library } from './scanner.ts';

const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

export const listLibraries = () =>
	all<Library & { titles: number }>("SELECT l.*, (SELECT COUNT(*) FROM items i WHERE i.library_id = l.id AND i.kind IN ('movie', 'series')) AS titles FROM libraries l ORDER BY l.name");

/** Returns an error message, or null once the library exists. */
export async function addLibrary(name: string, kind: string, folder: string, create = false): Promise<string | null> {
	name = name.trim().slice(0, 60);
	folder = folder.trim();
	if (!name) return 'Give the library a name.';
	if (kind !== 'movies' && kind !== 'shows') return 'Choose a library type.';
	if (!path.isAbsolute(folder)) return 'The folder must be a full path, like /media/movies.';
	folder = path.resolve(folder);
	if (folder === path.parse(folder).root) return 'Pick a folder, not the whole disk.';
	if ([config.configDir, config.cacheDir].some((d) => inside(folder, d) || inside(d, folder))) return "That folder holds the server's own data.";
	const clash = listLibraries().find((l) => inside(folder, l.path) || inside(l.path, folder));
	if (clash) return `That folder overlaps the library "${clash.name}".`;
	try {
		if (create) await mkdir(folder, { recursive: true });
		if (!(await stat(folder)).isDirectory()) return `${folder} is not a folder.`;
		await readdir(folder);
	} catch {
		return `The server cannot read ${folder}. With Docker, the folder must be mounted into the container.`;
	}
	run('INSERT INTO libraries (name, kind, path) VALUES (?, ?, ?)', name, kind, folder);
	watchLibraries();
	void scan();
	return null;
}

export function removeLibrary(id: number) {
	transaction(() => {
		run('DELETE FROM libraries WHERE id = ?', id);
		// SQLite reuses ids, so a stale grant would open the next library added.
		run('UPDATE users SET library_ids = (SELECT json_group_array(value) FROM json_each(users.library_ids) WHERE value != ?) WHERE library_ids IS NOT NULL', id);
	});
	watchLibraries();
}

/** Folder suggestions for the path inputs. */
export async function mediaFolders(): Promise<string[]> {
	const found = [config.mediaDir];
	for (const entry of await readdir(config.mediaDir, { withFileTypes: true }).catch(() => [])) {
		if (entry.isDirectory() && !entry.name.startsWith('.')) found.push(path.join(config.mediaDir, entry.name));
	}
	return found;
}
