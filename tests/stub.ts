// A stand-in for the TMDB API so tests need neither a key nor the internet.
import { createServer } from 'node:http';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const movies: Record<string, [number, string, string]> = { 'Direct Movie': [1, '2001-01-01', 'Drama'], 'Remux Movie': [2, '2005-01-01', 'Comedy'] };

export function startStub(): Promise<{ url: string; close: () => void }> {
	const server = createServer((req, res) => {
		const url = new URL(req.url!, 'http://stub');
		const json = (body: unknown, status = 200) => {
			res.writeHead(status, { 'content-type': 'application/json' });
			res.end(JSON.stringify(body));
		};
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
			resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
		})
	);
}
