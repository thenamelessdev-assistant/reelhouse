// A stand-in for the TMDB API so tests need neither a key nor the internet.
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import path from 'node:path';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const movies: Record<string, [number, string, string]> = { 'Direct Movie': [1, '2001-01-01', 'Drama'], 'Remux Movie': [2, '2005-01-01', 'Comedy'] };

/** Sends the first seconds at once, then the rest at roughly real-time speed, like a live feed. */
function live(res: ServerResponse, file: string) {
	const data = readFileSync(file);
	const second = Math.ceil(data.length / 60);
	res.writeHead(200, { 'content-type': 'video/mp2t' });
	res.write(data.subarray(0, second * 15));
	let sent = second * 15;
	const timer = setInterval(() => {
		res.write(data.subarray(sent, (sent += second)));
		if (sent >= data.length) res.end();
	}, 1000);
	res.on('close', () => clearInterval(timer));
}

function playlist(base: string) {
	const entry = (id: string, name: string, group: string, url: string, extra = '') =>
		`#EXTINF:-1 tvg-id="${id}" tvg-logo="${base}/img/logo.png" group-title="${group}",${name}\n${extra}${url}\n`;
	return (
		'#EXTM3U\n' +
		entry('news.us', 'Stub News (720p)', 'News', `${base}/live/h264.ts`) +
		entry('old.us', 'Old Codec TV [Not 24/7]', 'Movies;Classic', `${base}/live/mpeg2.ts`) +
		entry('backup.us', 'Backup Channel', 'News', `${base}/live/dead.ts`) +
		entry('backup.us', 'Backup Channel', 'News', `${base}/live/h264.ts?second`) +
		entry('picky.us', 'Picky Channel', 'Kids', `${base}/live/agent.ts`, '#EXTVLCOPT:http-user-agent=StubAgent/1.0\n') +
		entry('dead.us', 'Dead Channel', 'News', `${base}/live/dead.ts`) +
		entry('evil.us', 'Local File', 'News', 'file:///etc/passwd')
	);
}

/** `media` is the folder holding the generated iptv/ sample streams. */
export function startStub(media = ''): Promise<{ url: string; close: () => void }> {
	const server = createServer((req, res) => {
		const url = new URL(req.url!, 'http://stub');
		const json = (body: unknown, status = 200) => {
			res.writeHead(status, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		};
		const base = `http://${req.headers.host}`;
		if (url.pathname === '/iptv/countries/us.m3u') {
			res.writeHead(200, { 'content-type': 'audio/x-mpegurl' });
			return res.end(playlist(base));
		}
		if (url.pathname === '/secure/list.m3u') {
			if (req.headers.authorization !== `Basic ${Buffer.from('user:s@cret').toString('base64')}`) return json({}, 401);
			return res.end(`#EXTM3U\n#EXTINF:-1,Odd Segments\n${base}/odd/index.m3u8\n`);
		}
		// An HLS channel whose segments look like scripts, as many providers' do.
		if (url.pathname === '/odd/index.m3u8') {
			return res.end('#EXTM3U\n#EXT-X-TARGETDURATION:60\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:60,\nseg.php?n=0\n#EXT-X-ENDLIST\n');
		}
		if (url.pathname === '/odd/seg.php') return res.end(readFileSync(path.join(media, 'iptv/h264.ts')));
		if (url.pathname === '/live/h264.ts') return live(res, path.join(media, 'iptv/h264.ts'));
		if (url.pathname === '/live/mpeg2.ts') return live(res, path.join(media, 'iptv/mpeg2.ts'));
		if (url.pathname === '/live/agent.ts') {
			if (req.headers['user-agent'] !== 'StubAgent/1.0') return json({}, 403);
			return live(res, path.join(media, 'iptv/h264.ts'));
		}
		if (url.pathname.startsWith('/img/')) {
			res.writeHead(200, { 'content-type': 'image/png' });
			return res.end(PNG);
		}
		const query = url.searchParams.get('query') ?? '';
		if (url.pathname === '/search/movie') {
			const hit = movies[query];
			return json({ results: hit ? [{ id: hit[0], title: query, release_date: hit[1], poster_path: '/p.png' }] : [] });
		}
		const movie = /^\/movie\/(\d+)$/.exec(url.pathname);
		if (movie) {
			const [title, [, date, genre]] = Object.entries(movies).find(([, m]) => m[0] === Number(movie[1]))!;
			return json({
				title, release_date: date, overview: `Overview of ${title}`, vote_average: 7.5, runtime: 1, poster_path: '/p.png', backdrop_path: '/b.png',
				genres: [{ name: genre }], credits: { cast: [{ name: 'Stub Actor', character: 'Hero' }], crew: [{ job: 'Director', name: 'Stub Director' }] }
			});
		}
		if (url.pathname === '/search/tv') return json({ results: query !== 'Fake Show' ? [] : [{ id: 9, name: 'Fake Show', first_air_date: '2020-01-01' }] });
		if (url.pathname === '/tv/9') return json({ name: 'Fake Show', first_air_date: '2020-01-01', overview: 'A show', genres: [{ name: 'Drama' }], poster_path: '/s.png', seasons: [{ season_number: 1, poster_path: '/s1.png' }] });
		if (url.pathname === '/tv/9/season/1') return json({ episodes: [{ episode_number: 1, name: 'The Beginning', still_path: '/e1.png' }, { episode_number: 2, name: 'The Middle', still_path: '/e2.png' }] });
		json({ status_message: 'not found' }, 404);
	});
	return new Promise((resolve) =>
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address() as { port: number };
			resolve({
				url: `http://127.0.0.1:${port}`,
				close: () => {
					server.close();
					server.closeAllConnections();
				}
			});
		})
	);
}
