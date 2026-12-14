import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestMatch } from '../../src/lib/server/metadata/index.ts';
import { parseNfo } from '../../src/lib/server/metadata/nfo.ts';
import { resumeState } from '../../src/lib/server/library.ts';
import { parseRange } from '../../src/lib/server/serve.ts';
import { unplayable } from '../../src/lib/server/stream/decide.ts';
import { decodeText } from '../../src/lib/server/stream/subtitles.ts';
import { hashPassword, loginBlocked, recordLogin, verifyPassword } from '../../src/lib/server/auth.ts';
import { playableDuration, toMediaInfo, type MediaInfo } from '../../src/lib/server/probe.ts';

const info = (codec: string, audio: string, pixelFormat = 'yuv420p'): MediaInfo => ({
	container: 'matroska', duration: 60, bitrate: 0,
	video: { index: 0, codec, profile: '', pixelFormat, width: 1920, height: 1080, hdr: false },
	audio: [{ index: 1, codec: audio, channels: 2, language: 'eng', title: '', default: true }],
	subtitles: []
});
const caps = { containers: ['mp4', 'webm'], video: ['h264', 'vp9'], audio: ['aac', 'opus'] };
const why = (file: string, i: MediaInfo) => unplayable(file, i, caps);

test('direct play check', () => {
	assert.equal(why('a.mp4', info('h264', 'aac')), null);
	assert.match(why('a.mkv', info('h264', 'aac'))!, /MKV/);
	assert.match(why('a.mp4', info('h264', 'ac3'))!, /ac3/);
	assert.match(why('a.mp4', info('hevc', 'aac'))!, /hevc/);
	assert.match(why('a.mp4', info('h264', 'aac', 'yuv420p10le'))!, /yuv420p10le/);
});

test('trailing audio does not stretch the playlist', () => {
	const probed = toMediaInfo({ format: { duration: '32' }, streams: [{ codec_type: 'video', index: 0, tags: { DURATION: '00:00:20.000000000' } }] });
	assert.equal(playableDuration(probed), 20);
	assert.equal(playableDuration(info('h264', 'aac')), 60);
});

test('byte ranges', () => {
	assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
	assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 });
	assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 });
	assert.equal(parseRange('bytes=1000-', 1000), false);
	assert.equal(parseRange(null, 1000), null);
	assert.equal(parseRange('nonsense', 1000), null);
});

test('resume points', () => {
	assert.deepEqual(resumeState(10, 7200), { position: 0, watched: false });
	assert.deepEqual(resumeState(3600, 7200), { position: 3600, watched: false });
	assert.deepEqual(resumeState(7000, 7200), { position: 0, watched: true });
});

test('matching prefers the right year and refuses strangers', () => {
	const results = [
		{ provider: 'tmdb' as const, title: 'Dune', year: 1984 },
		{ provider: 'tmdb' as const, title: 'Dune', year: 2021 }
	];
	assert.equal(bestMatch(results, 'Dune', 2021)?.year, 2021);
	assert.equal(bestMatch([{ provider: 'wikipedia' as const, title: 'Something Else', year: 2021 }], 'Dune', 2021), null);
});

test('nfo files', () => {
	const m = parseNfo(`<?xml version="1.0"?><movie><title>Tom &amp; Jerry</title><year>1992</year><plot><![CDATA[Cat <3 mouse]]></plot>
		<genre>Comedy</genre><genre>Family</genre><set><name>x</name></set><uniqueid type="tmdb">42</uniqueid>
		<actor><name>A B</name><role>Tom</role></actor></movie>`)!;
	assert.equal(m.title, 'Tom & Jerry');
	assert.equal(m.overview, 'Cat <3 mouse');
	assert.deepEqual(m.genres, ['Comedy', 'Family']);
	assert.equal(m.tmdbId, '42');
	assert.deepEqual(m.credits, [{ name: 'A B', role: 'actor', character: 'Tom' }]);
	assert.equal(parseNfo('https://www.imdb.com/title/tt0000000/'), null);
});

test('legacy subtitle encodings', () => {
	assert.equal(decodeText(Buffer.from([0xf5, 0xfb]), 'hun'), 'őű');
	assert.equal(decodeText(Buffer.from('őű'), 'hun'), 'őű');
});

test('passwords and login throttling', async () => {
	const hash = await hashPassword('correct horse');
	assert.equal(await verifyPassword('correct horse', hash), true);
	assert.equal(await verifyPassword('wrong horse', hash), false);
	for (let i = 0; i < 10; i++) recordLogin('x', false);
	assert.equal(loginBlocked('x'), true);
	recordLogin('x', true);
	assert.equal(loginBlocked('x'), false);
});
