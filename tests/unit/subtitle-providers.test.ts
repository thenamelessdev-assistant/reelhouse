// The providers against a fake service, for the cases the end-to-end run cannot easily produce.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';
import type { Wanted } from '../../src/lib/server/subtitles/types.ts';

let status = 200;
let episodeYear = 2005;
const server = createServer((req, res) => {
	const url = new URL(req.url!, 'http://stub');
	const json = (body: unknown, code = 200, headers = {}) => {
		res.writeHead(code, { 'content-type': 'application/json', ...headers });
		res.end(JSON.stringify(body));
	};
	if (url.pathname === '/shows/search/Twins') return json({ shows: [{ id: 'a', name: 'Twins' }, { id: 'b', name: 'Twins' }] });
	if (url.pathname === '/shows/search/Remade') return json({ shows: [{ id: 'old', name: 'Remade', tmdbId: 1 }] });
	if (url.pathname === '/subtitles') {
		return json({ data: [{ attributes: { language: 'en', files: [{ file_id: 1 }], feature_details: { parent_title: 'Remade', season_number: 1, episode_number: 1, year: episodeYear } } }] });
	}
	if (url.pathname === '/login') return json({}, 401);
	if (url.pathname === '/download') return json({}, status, status === 429 ? { 'retry-after': '30' } : {});
	json({ matchingSubtitles: [{ subtitleId: 'x', completed: true }] });
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
process.env.GESTDOWN_URL = process.env.OPENSUBTITLES_URL = url;
const { gestdown } = await import('../../src/lib/server/subtitles/gestdown.ts');
const { opensubtitles } = await import('../../src/lib/server/subtitles/opensubtitles.ts');
const { ProviderPaused } = await import('../../src/lib/server/subtitles/types.ts');
after(() => server.close());

const wanted = (extra: Partial<Wanted>): Wanted => ({ kind: 'episode', title: 'Remade', year: 2004, season: 1, episode: 1, tmdbId: null, fileName: 'a.mkv', hash: '0', exactOnly: false, ...extra });

test('a different show with the same name is not used', async () => {
	assert.equal((await gestdown.search(wanted({ title: 'Twins' }), 'eng')).length, 0, 'ambiguous');
	assert.equal((await gestdown.search(wanted({ tmdbId: '2' }), 'eng')).length, 0, 'conflicting id');
	assert.equal((await gestdown.search(wanted({ tmdbId: '1' }), 'eng')).length, 1);
});

test('remake years and exact-only files', async () => {
	const os = opensubtitles({ apiKey: 'k', username: '', password: '' });
	assert.equal((await os.search(wanted({}), 'eng')).length, 1);
	episodeYear = 1978;
	assert.equal((await os.search(wanted({}), 'eng')).length, 0);
	episodeYear = 2005;
	assert.equal((await os.search(wanted({ exactOnly: true }), 'eng')).length, 0);
	assert.equal((await gestdown.search(wanted({ tmdbId: '1', exactOnly: true }), 'eng')).length, 0);
});

test('slow down, quota and bad password pause for different lengths', async () => {
	const pause = async (credentials: { apiKey: string; username: string; password: string }) => {
		const error = await opensubtitles(credentials).download('1').then(() => null, (e) => e);
		assert.ok(error instanceof ProviderPaused, String(error));
		return error.until - Date.now();
	};
	const anonymous = { apiKey: 'k', username: '', password: '' };
	status = 429;
	assert.ok((await pause(anonymous)) <= 30_000);
	status = 406;
	assert.ok((await pause(anonymous)) > 3_600_000);
	assert.ok((await pause({ apiKey: 'k', username: 'u', password: 'wrong' })) > 365 * 86_400_000);
});
