// Boots the production build and drives it over HTTP. Needs `npm run build` and ffmpeg.
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { startStub, subtitleCalls } from '../stub.ts';

const root = mkdtempSync(path.join(tmpdir(), 'reelhouse-'));
const media = path.join(root, 'media');
const port = 18000 + Math.floor(Math.random() * 1000);
const base = `http://127.0.0.1:${port}`;
let server: ChildProcess;
let stub: Awaited<ReturnType<typeof startStub>>;
let output = '';

type Client = ReturnType<typeof client>;
function client() {
	let cookie = '';
	const request = async (url: string, init: RequestInit = {}) => {
		const headers = new Headers(init.headers);
		headers.set('origin', base);
		if (cookie) headers.set('cookie', cookie);
		const response = await fetch(base + url, { ...init, headers, redirect: 'manual' });
		for (const value of response.headers.getSetCookie()) cookie = value.split(';')[0];
		return response;
	};
	return {
		get: (url: string, headers?: Record<string, string>) => request(url, { headers }),
		form: (url: string, data: Record<string, string>) => request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' }, body: new URLSearchParams(data) }),
		json: (url: string, body: unknown) => request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
	};
}

const admin: Client = client();
const database = () => new DatabaseSync(path.join(root, 'config', 'reelhouse.db'), { readOnly: true });
function query<T>(sql: string): T[] {
	const db = database();
	try {
		return db.prepare(sql).all() as T[];
	} finally {
		db.close();
	}
}
const itemId = (title: string) => query<{ id: number }>(`SELECT id FROM items WHERE title = '${title}'`)[0]?.id;

async function idle() {
	await sleep(300);
	for (let i = 0; i < 300; i++) {
		const status = (await (await admin.get('/api/scan')).json()) as { running: boolean };
		if (!status.running) return;
		await sleep(200);
	}
	throw new Error('Scan did not finish');
}

const CHROME = { containers: ['mp4', 'webm'], video: ['h264', 'vp9'], audio: ['aac', 'mp3', 'opus'] };

interface Playback {
	mode: string;
	url: string;
	duration: number;
	position: number;
	subtitles: { id: string; url: string; language: string }[];
	next: { id: number } | null;
}

async function play(who: Client, id: number, extra: object = {}) {
	const response = await who.json(`/api/play/${id}`, { caps: CHROME, ...extra });
	assert.equal(response.status, 200, await response.clone().text());
	return (await response.json()) as Playback;
}

/** First video timestamp and codec list of a downloaded segment. */
async function inspect(url: string) {
	const response = await admin.get(url);
	assert.equal(response.status, 200, `${url}: ${output.slice(-2000)}`);
	const file = path.join(root, 'segment.ts');
	writeFileSync(file, Buffer.from(await response.arrayBuffer()));
	const probe = (args: string[]) => execFileSync(process.env.FFPROBE_PATH || 'ffprobe', ['-v', 'error', ...args, file]).toString();
	const times = probe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0']).split('\n').map(parseFloat).filter(Number.isFinite);
	return { start: Math.min(...times), codecs: probe(['-show_entries', 'stream=codec_name', '-of', 'csv=p=0']) };
}

before(async () => {
	execFileSync('bash', ['tests/media.sh', media], { stdio: 'inherit' });
	stub = await startStub(media);
	server = spawn('node', ['server.js'], {
		env: {
			...process.env,
			PORT: String(port),
			CONFIG_DIR: path.join(root, 'config'),
			CACHE_DIR: path.join(root, 'cache'),
			MEDIA_DIR: media,
			TMDB_URL: stub.url,
			IPTV_URL: `${stub.url}/iptv`,
			GESTDOWN_URL: `${stub.url}/gestdown`,
			OPENSUBTITLES_URL: `${stub.url}/os`,
			SUBTITLE_DELAY_MS: '0',
			SUBTITLE_SETTLE_MS: '0',
			TMDB_IMAGE_URL: `${stub.url}/img`,
			TMDB_API_KEY: 'test'
		}
	});
	server.stdout!.on('data', (d) => (output += d));
	server.stderr!.on('data', (d) => (output += d));
	for (let i = 0; i < 100; i++) {
		if (await fetch(`${base}/api/health`).then((r) => r.ok, () => false)) return;
		await sleep(100);
	}
	throw new Error(`Server did not start:\n${output}`);
});

after(async () => {
	server?.kill('SIGTERM');
	await sleep(500);
	stub?.close();
	rmSync(root, { recursive: true, force: true });
});

test('a fresh server sends visitors to setup and protects everything else', async () => {
	const visitor = client();
	const home = await visitor.get('/');
	assert.equal(home.status, 303);
	assert.equal(home.headers.get('location'), '/setup');
	for (const url of ['/api/scan', '/api/stream/1', '/images/0123456789abcdef0123456789abcdef.jpg']) assert.equal((await visitor.get(url)).status, 401, url);
});

test('setup creates the admin, the libraries, and scans them', async () => {
	assert.equal((await admin.form('/setup?/account', { username: 'boss', password: 'short', confirm: 'short' })).status, 400);
	const account = await admin.form('/setup?/account', { username: 'boss', password: 'password123', confirm: 'password123' });
	assert.equal(account.status, 303, output);
	const library = await admin.form('/setup?/library', { online: 'on', movies: 'on', movies_path: `${media}/movies`, shows: 'on', shows_path: `${media}/shows` });
	assert.equal(library.status, 303, await library.text());
	await idle();

	const titles = query<{ kind: string; title: string; match_status: string }>('SELECT kind, title, match_status FROM items ORDER BY kind, title');
	assert.deepEqual(
		titles.map((t) => `${t.kind}:${t.title}:${t.match_status}`),
		[
			'episode:Episode 1:unmatched',
			'episode:The Beginning:matched',
			'episode:The Middle:matched',
			'movie:Broken Movie:unmatched',
			'movie:Direct Movie:matched',
			'movie:Folder One:unmatched',
			'movie:Folder Two:unmatched',
			'movie:Old Codec:unmatched',
			'movie:Remux Movie:matched',
			'movie:Split Film (CD 1):unmatched',
			'movie:Split Film (CD 2):unmatched',
			'season:Season 1:matched',
			'season:Season 2:matched',
			'series:Fake Show:matched',
			'series:Packed Show:unmatched'
		],
		output
	);
	const home = await (await admin.get('/')).text();
	assert.match(home, /Direct Movie/);
	assert.match(home, /Fake Show/);

	// Setup cannot be replayed, and a second "first admin" cannot be created.
	const intruder = client();
	await intruder.form('/setup?/account', { username: 'intruder', password: 'password123', confirm: 'password123' });
	assert.equal(query('SELECT * FROM users').length, 1);
});

test('every page renders', async () => {
	const ids = query<{ id: number }>('SELECT id FROM items').map((r) => `/item/${r.id}`);
	const pages = ['/', '/library/1', '/library/2?sort=year&filter=unwatched&genre=Drama', '/search?q=Stub+Actor', '/account', '/admin', '/admin/libraries', '/admin/users', '/admin/settings', '/admin/logs', ...ids, `/watch/${itemId('Direct Movie')}`];
	for (const page of pages) assert.equal((await admin.get(page)).status, 200, `${page}\n${output.slice(-3000)}`);
	assert.equal((await admin.get('/item/999999')).status, 404);
	assert.equal((await admin.get('/library/999999')).status, 404);
});

test('direct play serves byte ranges', async () => {
	const playback = await play(admin, itemId('Direct Movie'));
	assert.equal(playback.mode, 'direct');
	const part = await admin.get(playback.url, { range: 'bytes=0-99' });
	assert.equal(part.status, 206);
	assert.equal((await part.arrayBuffer()).byteLength, 100);
	assert.equal((await admin.get(playback.url, { range: 'bytes=99999999-' })).status, 416);
});

for (const [title, mode] of [['Remux Movie', 'remux'], ['Old Codec', 'transcode']]) {
	test(`${mode}: segments are playable and line up after seeking`, async () => {
		const playback = await play(admin, itemId(title));
		assert.equal(playback.mode, mode);
		const playlist = await (await admin.get(playback.url)).text();
		const lengths = [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].map((m) => Number(m[1]));
		assert.ok(Math.abs(lengths.reduce((a, b) => a + b, 0) - playback.duration) < 0.1);
		const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
		const at = (i: number) => playback.url.replace('index.m3u8', `${i}.ts`);

		// Jump ahead first (a fresh ffmpeg), then go back to the start.
		const last = lengths.length - 2;
		const later = await inspect(at(last));
		const first = await inspect(at(0));
		assert.match(first.codecs, /h264/);
		assert.match(first.codecs, /aac/);
		assert.ok(Math.abs(later.start - first.start - starts[last]) < 0.25, `segment ${last} starts at ${later.start - first.start}, expected ${starts[last]}`);
		for (let i = 1; i < lengths.length; i++) {
			const segment = await inspect(at(i));
			assert.ok(Math.abs(segment.start - first.start - starts[i]) < 0.25, `segment ${i} starts at ${segment.start - first.start}, expected ${starts[i]}`);
		}
		assert.equal((await admin.get(at(999))).status, 500);
	});
}

test('sidecar subtitles are converted from legacy encodings', async () => {
	const playback = await play(admin, itemId('Remux Movie'));
	const track = playback.subtitles.find((s) => s.language === 'hun')!;
	const vtt = await (await admin.get(track.url)).text();
	assert.match(vtt, /^WEBVTT/);
	assert.match(vtt, /sidecar őű/);
});

test('unreadable files give a clear message', async () => {
	const response = await admin.json(`/api/play/${itemId('Broken Movie')}`, { caps: CHROME });
	assert.equal(response.status, 422);
	assert.match(((await response.json()) as { message: string }).message, /could not be read/);
});

test('progress, watched state and next episode', async () => {
	const episode = itemId('The Beginning');
	await admin.json('/api/progress', { itemId: episode, position: 6 });
	assert.equal((await play(admin, episode)).position, 6);
	await admin.json('/api/progress', { itemId: episode, position: 11.8 });
	const playback = await play(admin, episode);
	assert.equal(playback.position, 0);
	assert.equal(playback.next?.id, itemId('The Middle'));
	assert.match(await (await admin.get('/')).text(), /Next up/);
});

test('restricted users only see their libraries', async () => {
	const shows = query<{ id: number }>("SELECT id FROM libraries WHERE kind = 'shows'")[0].id;
	const created = await admin.form('/admin/users?/create', { username: 'kid', password: 'password123', library: String(shows) });
	assert.equal(created.status, 200);
	const kid = client();
	assert.equal((await kid.form('/login', { username: 'kid', password: 'wrong-password' })).status, 401);
	assert.equal((await kid.form('/login', { username: 'kid', password: 'password123' })).status, 303);
	const home = await (await kid.get('/')).text();
	assert.match(home, /Fake Show/);
	assert.doesNotMatch(home, /Direct Movie/);
	const movie = itemId('Direct Movie');
	const file = query<{ id: number }>(`SELECT id FROM files WHERE item_id = ${movie}`)[0].id;
	assert.equal((await kid.get(`/item/${movie}`)).status, 404);
	assert.equal((await kid.get(`/api/stream/${file}`)).status, 404);
	assert.equal((await kid.json(`/api/play/${movie}`, { caps: CHROME })).status, 422);
	assert.equal((await kid.get('/admin')).status, 403);
	assert.equal((await kid.get('/admin/settings/__data.json')).status, 403);
	for (const url of ['/%61dmin', '/%61dmin/logs', '/%61dmin/users/__data.json', '/admi%6E/settings']) assert.equal((await kid.get(url)).status, 403, url);
	assert.equal((await kid.form('/admin/users?/create', { username: 'evil', password: 'password123', admin: 'on' })).status, 403);
	assert.equal((await kid.form(`/item/${itemId('Fake Show')}?/refresh`, {})).status, 403);

	// Another user's stream is not reachable.
	const mine = await play(admin, itemId('Old Codec'));
	assert.equal((await kid.get(mine.url)).status, 404);
});

test('removing a library revokes grants, so a reused id opens nothing', async () => {
	const extra = path.join(media, 'extra');
	const private_ = path.join(media, 'private');
	mkdirSync(extra);
	mkdirSync(private_);
	await admin.form('/admin/libraries?/add', { name: 'Extra', kind: 'movies', path: extra });
	const [{ id }] = query<{ id: number }>("SELECT id FROM libraries WHERE name = 'Extra'");
	await admin.form('/admin/users?/create', { username: 'guest', password: 'password123', library: String(id) });
	await admin.form('/admin/libraries?/remove', { id: String(id) });
	await admin.form('/admin/libraries?/add', { name: 'Private', kind: 'movies', path: private_ });
	assert.equal(query<{ id: number }>("SELECT id FROM libraries WHERE name = 'Private'")[0].id, id, 'precondition: SQLite reused the id');
	assert.equal(query<{ library_ids: string }>("SELECT library_ids FROM users WHERE username = 'guest'")[0].library_ids, '[]');
	await admin.form('/admin/libraries?/remove', { id: String(id) });
	await idle();
});

test('parallel password guesses are throttled', async () => {
	const statuses = await Promise.all(Array.from({ length: 30 }, () => client().form('/login', { username: 'nobody', password: 'wrong-password' }).then((r) => r.status)));
	assert.equal(statuses.filter((s) => s === 401).length, 10);
	assert.equal(statuses.filter((s) => s === 429).length, 20);
});

test('watch history returns with a file that was temporarily gone', async () => {
	const episode = () => itemId('The Middle');
	await admin.json('/api/userdata', { itemId: episode(), watched: true });
	const file = `${media}/shows/Fake Show/Season 1/Fake Show S01E02.mkv`;
	renameSync(file, `${root}/away.mkv`);
	await admin.form('/admin?/scan', {});
	await idle();
	assert.equal(episode(), undefined);
	renameSync(`${root}/away.mkv`, file);
	await admin.form('/admin?/scan', {});
	await idle();
	assert.equal(query<{ watched: number }>(`SELECT watched FROM userdata WHERE item_id = ${episode()} AND user_id = 1`)[0]?.watched, 1);

	// A link into an offline drive keeps its entry.
	renameSync(file, `${root}/offline.mkv`);
	symlinkSync(`${root}/offline.mkv`, file);
	await admin.form('/admin?/scan', {});
	await idle();
	const before = episode();
	renameSync(`${root}/offline.mkv`, `${root}/unplugged.mkv`);
	await admin.form('/admin?/scan', {});
	await idle();
	assert.equal(episode(), before);
	unlinkSync(file);
	renameSync(`${root}/unplugged.mkv`, file);
});

test('cross-site form posts are rejected', async () => {
	const response = await fetch(`${base}/login`, { method: 'POST', headers: { origin: 'http://evil.example', 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=boss&password=password123' });
	assert.equal(response.status, 403);
});

test('rescans follow renames and deletions but survive a vanished drive', async () => {
	const before = itemId('Direct Movie');
	await admin.json('/api/userdata', { itemId: before, favorite: true });
	renameSync(`${media}/movies/Direct Movie (2001)`, `${media}/movies/Direct.Movie.2001.720p`);
	unlinkSync(`${media}/movies/Old Codec (1999).avi`);
	await admin.form('/admin?/scan', {});
	await idle();
	assert.equal(itemId('Direct Movie'), before, 'same title keeps its identity and favorites');
	assert.equal(itemId('Old Codec'), undefined);

	renameSync(`${media}/movies`, `${media}/unmounted`);
	await admin.form('/admin?/scan', {});
	await idle();
	assert.equal(itemId('Direct Movie'), before);
	renameSync(`${media}/unmounted`, `${media}/movies`);
});

const channelId = (name: string) => query<{ id: number }>(`SELECT id FROM channels WHERE name = '${name}'`)[0]?.id;

let viewers = 0;
async function tune(who: Client, name: string, viewer = `testviewer${++viewers}`) {
	return who.json(`/api/live/${channelId(name)}`, { viewer });
}
const leave = (viewer: string) => admin.json(`/api/live/leave/${viewer}`, {});

async function firstSegment(who: Client, url: string) {
	const playlist = await who.get(url);
	assert.equal(playlist.status, 200, output.slice(-2000));
	const segment = /^\d+\.ts$/m.exec(await playlist.text())![0];
	return inspect(url.replace('index.m3u8', segment));
}

test('live TV: channels are fetched, listed and protected', async () => {
	assert.equal((await admin.get('/live')).status, 404, 'off until enabled');
	const saved = await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'iptv-org', countries: 'us', max_channels: '4' });
	assert.equal(saved.status, 200, await saved.clone().text());
	assert.deepEqual(query<{ name: string }>('SELECT name FROM channels ORDER BY position').map((c) => c.name), ['Stub News', 'Old Codec TV', 'Backup Channel', 'Picky Channel', 'Dead Channel']);
	const list = await (await admin.get('/live?group=News')).text();
	assert.match(list, /Stub News/);
	assert.doesNotMatch(list, /Picky Channel/);
	assert.doesNotMatch(list, /live\/h264/, 'stream addresses stay on the server');
	assert.doesNotMatch(await (await admin.get(`/live/${channelId('Stub News')}`)).text(), /h264\.ts/);

	await admin.json('/api/live/favorite', { id: channelId('Picky Channel'), favorite: true });
	await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'iptv-org', countries: 'us', max_channels: '4' });
	assert.match(await (await admin.get('/live?favorites=1')).text(), /Picky Channel/, 'favorites survive a refresh');

	const failed = await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'iptv-org', countries: 'zz', max_channels: '4' });
	assert.equal(failed.status, 502);
	assert.equal(query('SELECT * FROM channels').length, 5, 'a failed refresh keeps the old list');
	await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'iptv-org', countries: 'us', max_channels: '4' });

	// The restricted account from earlier was not granted Live TV.
	const kid = client();
	execFileSync('node', ['reset-password.js', 'kid'], { env: { ...process.env, CONFIG_DIR: path.join(root, 'config') } });
	const printed = execFileSync('node', ['reset-password.js', 'kid'], { env: { ...process.env, CONFIG_DIR: path.join(root, 'config') } }).toString();
	await kid.form('/login', { username: 'kid', password: /for kid: (\S+)/.exec(printed)![1] });
	assert.equal((await kid.get('/')).status, 200);
	for (const url of ['/live', '/%6Cive', `/live/${channelId('Stub News')}`]) assert.equal((await kid.get(url)).status, 404, url);
	assert.equal((await tune(kid, 'Stub News')).status, 404);
	assert.equal((await kid.get('/admin/livetv')).status, 403);
});

test('live TV: plays, converts, falls back, and cleans up', async () => {
	for (const name of ['Stub News', 'Old Codec TV', 'Backup Channel', 'Picky Channel']) {
		const response = await tune(admin, name);
		assert.equal(response.status, 200, `${name}: ${await response.clone().text()}\n${output.slice(-2000)}`);
		const { url } = (await response.json()) as { url: string };
		const segment = await firstSegment(admin, url);
		assert.match(segment.codecs, /h264/, name);
		assert.match(segment.codecs, /aac/, name);
		assert.equal((await admin.get(url.replace('index.m3u8', '..%2f..%2freelhouse.db'))).status, 404);
		await leave(url.split('/').at(-2)!);
		assert.equal((await admin.get(url)).status, 404, 'the stream stops when its last viewer leaves');
	}
	const dead = await tune(admin, 'Dead Channel');
	assert.equal(dead.status, 502);
	assert.match(((await dead.json()) as { message: string }).message, /not responding/);
});

test('live TV: viewers of one channel share a stream', async () => {
	const [a, b] = (await Promise.all(['shared-one', 'shared-two'].map(async (v) => (await tune(admin, 'Stub News', v)).json()))) as { url: string }[];
	assert.equal(a.url.split('/')[4], b.url.split('/')[4]);
	await leave('shared-one');
	assert.equal((await admin.get(b.url)).status, 200, 'the other viewer keeps watching');
	await admin.form('/admin/livetv?/save', { source: 'iptv-org', countries: 'us' });
	assert.equal((await admin.get('/api/live/leave/x')).status, 404);
	await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'iptv-org', countries: 'us' });
	assert.equal((await admin.get(b.url)).status, 410, 'a deliberate stop tells the player not to reconnect');
});

test('live TV: cancelling and device limits', async () => {
	// Leaving before the channel has started must not leave it running.
	await leave('changed-my-mind');
	assert.equal((await tune(admin, 'Stub News', 'changed-my-mind')).status, 410);

	const urls: string[] = [];
	for (const [i, name] of ['Stub News', 'Old Codec TV', 'Picky Channel', 'Backup Channel'].entries()) {
		const response = await tune(admin, name, `device-number-${i}`);
		assert.equal(response.status, 200, await response.clone().text());
		urls.push(((await response.json()) as { url: string }).url);
	}
	assert.equal((await admin.get(urls[0])).status, 410, 'the oldest device is told to stop');
	assert.equal((await admin.get(urls[3])).status, 200);
	for (let i = 0; i < 4; i++) await leave(`device-number-${i}`);
});

test('live TV: playlists with odd segment names and passwords work', async () => {
	const secured = `${stub.url.replace('//', '//user:s%40cret@')}/secure/list.m3u`;
	const saved = await admin.form('/admin/livetv?/save', { enabled: 'on', source: 'url', url: secured });
	assert.equal(saved.status, 200, await saved.clone().text());
	const response = await tune(admin, 'Odd Segments', 'odd-segments');
	assert.equal(response.status, 200, `${await response.clone().text()}\n${output.slice(-2000)}`);
	const { url } = (await response.json()) as { url: string };
	assert.match((await firstSegment(admin, url)).codecs, /h264/);
	await leave('odd-segments');
	assert.doesNotMatch(output, /s%40cret|s@cret/);
	assert.doesNotMatch(await (await admin.get('/admin/livetv')).text(), /s%40cret/);
});

const downloaded = () =>
	query<{ title: string; language: string; name: string }>(
		'SELECT i.title, d.language, d.name FROM downloaded_subtitles d JOIN files f ON f.id = d.file_id JOIN items i ON i.id = f.item_id ORDER BY i.title'
	);

async function until(check: () => boolean) {
	for (let i = 0; i < 100 && !check(); i++) await sleep(100);
	assert.ok(check(), output.slice(-2000));
}

/** The background sweep has no status endpoint; wait for it to go quiet. */
async function subtitlesQuiet() {
	for (let seen = -1; seen !== subtitleCalls.length; ) {
		seen = subtitleCalls.length;
		await sleep(600);
	}
}

test('subtitles are fetched for episodes without any key', async () => {
	assert.equal((await admin.form('/admin/subtitles?/save', { auto: 'on', languages: 'en' })).status, 200);
	await until(() => downloaded().filter((d) => d.language === 'eng').length >= 2);
	assert.deepEqual(
		downloaded().filter((d) => d.title.startsWith('The')).map((d) => `${d.title}:${d.language}`),
		['The Beginning:eng', 'The Middle:eng']
	);
	const playback = await play(admin, itemId('The Beginning'));
	const track = playback.subtitles.find((s) => s.id.startsWith('d'))!;
	assert.match(await (await admin.get(track.url)).text(), /Gestdown episode 1/);
	assert.equal(subtitleCalls.some((c) => c.includes('/os/')), false, 'OpenSubtitles is not contacted without a key');
});

test('with a key, movies get the best matching subtitle once', async () => {
	const saved = await admin.form('/admin/subtitles?/save', { auto: 'on', languages: 'en, hu', key: 'oskey', username: 'me', password: 's3cret-pass' });
	assert.equal(saved.status, 200, await saved.clone().text());
	await until(() => downloaded().some((d) => d.title === 'Remux Movie' && d.language === 'eng'));
	const mine = downloaded().filter((d) => d.title === 'Remux Movie');
	// It already has a Hungarian sidecar file; the hash match wins over popularity.
	assert.deepEqual(mine.map((d) => d.language), ['eng']);
	assert.match(mine[0].name, /^[0-9a-f]{16}\.en\.opensubtitles-3\.srt$/);
	assert.ok(subtitleCalls.includes('POST /os/download'));
	assert.doesNotMatch(await (await admin.get('/admin/subtitles')).text(), /oskey|s3cret-pass/, 'secrets stay on the server');

	await subtitlesQuiet();
	const searches = subtitleCalls.length;
	await admin.form('/admin?/scan', {});
	await idle();
	await sleep(500);
	assert.deepEqual(subtitleCalls.slice(searches), [], 'nothing is searched twice');
});

test('an administrator can search, download and remove subtitles', async () => {
	const movie = itemId('Remux Movie');
	const file = query<{ id: number }>(`SELECT id FROM files WHERE item_id = ${movie}`)[0].id;
	const found = await admin.form(`/item/${movie}?/findSubtitles`, { file: String(file), language: 'en' });
	assert.match(await found.text(), /Release 2/);
	const added = await admin.form(`/item/${movie}?/downloadSubtitle`, { file: String(file), language: 'en', provider: 'opensubtitles', id: '2' });
	assert.equal(added.status, 200, await added.clone().text());
	for (const { id } of query<{ id: number }>(`SELECT id FROM downloaded_subtitles WHERE file_id = ${file}`)) {
		await admin.form(`/item/${movie}?/removeSubtitle`, { file: String(file), subtitle: String(id) });
	}
	await admin.form('/admin?/scan', {});
	await idle();
	await sleep(500);
	assert.equal(downloaded().filter((d) => d.title === 'Remux Movie').length, 0, 'removed subtitles do not come back');
	// Not even after the settings are saved again, which forgets earlier searches.
	await admin.form('/admin/subtitles?/save', { auto: 'on', languages: 'en' });
	await sleep(300);
	await subtitlesQuiet();
	assert.equal(downloaded().filter((d) => d.title === 'Remux Movie').length, 0);

	// A file belonging to another title cannot be targeted, and ordinary users cannot spend the quota.
	assert.equal((await admin.form(`/item/${itemId('Direct Movie')}?/findSubtitles`, { file: String(file), language: 'en' })).status, 404);
	const kid = client();
	const printed = execFileSync('node', ['reset-password.js', 'kid'], { env: { ...process.env, CONFIG_DIR: path.join(root, 'config') } }).toString();
	await kid.form('/login', { username: 'kid', password: /for kid: (\S+)/.exec(printed)![1] });
	assert.equal((await kid.form(`/item/${itemId('The Beginning')}?/findSubtitles`, { file: '1', language: 'en' })).status, 403);
});

test('the password reset script issues a working password', async () => {
	const printed = execFileSync('node', ['reset-password.js', 'kid'], { env: { ...process.env, CONFIG_DIR: path.join(root, 'config') } }).toString();
	const password = /New password for kid: (\S+)/.exec(printed)![1];
	assert.equal((await client().form('/login', { username: 'kid', password })).status, 303);
});

test('signing out ends the session', async () => {
	const who = client();
	await who.form('/login', { username: 'boss', password: 'password123' });
	assert.equal((await who.get('/')).status, 200);
	await who.form('/logout', {});
	assert.equal((await who.get('/api/scan')).status, 401);
});
