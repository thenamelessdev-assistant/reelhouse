import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEpisode, parseSeasonFolder, parseSeasonPack, parseTitle, subtitleTags } from '../../src/lib/server/parse.ts';

test('movie titles and years', () => {
	const cases: [string, string, number | null][] = [
		['Heat (1995)', 'Heat', 1995],
		['The.Matrix.1999.1080p.BluRay.x264-GROUP', 'The Matrix', 1999],
		['2001 A Space Odyssey (1968)', '2001 A Space Odyssey', 1968],
		['2001.A.Space.Odyssey.1968.720p', '2001 A Space Odyssey', 1968],
		['1917.2019.2160p.UHD', '1917', 2019],
		['Blade Runner 2049 (2017) [1080p]', 'Blade Runner 2049', 2017],
		['Alien [Remastered]', 'Alien', null],
		['Mr. Nobody (2009)', 'Mr. Nobody', 2009],
		['some_movie_WEB-DL', 'some movie', null],
		['1917', '1917', null]
	];
	for (const [input, title, year] of cases) assert.deepEqual(parseTitle(input), { title, year }, input);
});

test('episode numbers', () => {
	const pick = (name: string, season: number | null = null) => {
		const e = parseEpisode(name, season);
		return e && [e.season, e.episode, e.episodeEnd, e.title];
	};
	assert.deepEqual(pick('Severance S01E02 Half Loop'), [1, 2, null, 'Half Loop']);
	assert.deepEqual(pick('severance.s02e10.1080p.web.h264'), [2, 10, null, null]);
	assert.deepEqual(pick('Show S01E01E02'), [1, 1, 2, null]);
	assert.deepEqual(pick('Show S01E01-E03 - Pilot'), [1, 1, 3, 'Pilot']);
	assert.deepEqual(pick('Show S01E04-720p'), [1, 4, null, null]);
	assert.deepEqual(pick('Show 3x07'), [3, 7, null, null]);
	assert.deepEqual(pick('04 - The Fourth', 2), [2, 4, null, 'The Fourth']);
	assert.deepEqual(pick('Episode 5', 1), [1, 5, null, null]);
	assert.equal(pick('Show 1920x1080'), null);
	assert.equal(pick('just a video'), null);
	assert.deepEqual(pick('Under_Show_S01E01'), [1, 1, null, null]);
});

test('season pack folders', () => {
	assert.deepEqual(parseSeasonPack('Severance.S01.1080p.WEB-DL'), { name: 'Severance', season: 1 });
	assert.deepEqual(parseSeasonPack('The Show (2020) Season 2'), { name: 'The Show (2020)', season: 2 });
	assert.deepEqual(parseSeasonPack('Show.S03E01.720p'), { name: 'Show', season: 3 });
	for (const name of ['Severance', 'S.W.A.T.', 'Se7en', 'Apollo S13x']) assert.equal(parseSeasonPack(name), null, name);
});

test('season folders and subtitle tags', () => {
	assert.equal(parseSeasonFolder('Season 03'), 3);
	assert.equal(parseSeasonFolder('S1'), 1);
	assert.equal(parseSeasonFolder('Specials'), 0);
	assert.equal(parseSeasonFolder('Severance'), null);
	assert.deepEqual(subtitleTags('.en.forced'), { language: 'eng', forced: true, sdh: false });
	assert.deepEqual(subtitleTags('.hun'), { language: 'hun', forced: false, sdh: false });
});
