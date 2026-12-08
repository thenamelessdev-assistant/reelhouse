import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLocalAddress } from '../../src/lib/server/livetv/address.ts';
import { parseCountries } from '../../src/lib/server/livetv/channels.ts';
import { parseM3u } from '../../src/lib/server/livetv/m3u.ts';
import { pickVariant } from '../../src/lib/server/livetv/variant.ts';
import { inputArgs, pickStreams } from '../../src/lib/server/livetv/stream.ts';

test('playlist parsing', () => {
	const channels = parseM3u(
		[
			'#EXTM3U x-tvg-url="http://example/guide.xml"',
			'#EXTINF:-1 tvg-id="A.us@SD" tvg-logo="http://img/a,b.png" group-title="News;Undefined",Alpha, the channel (720p) [Geo-blocked]',
			'#EXTVLCOPT:http-referrer=http://ref/',
			'#EXTVLCOPT:http-user-agent=Agent=1\r',
			'http://one/a.m3u8',
			'#EXTINF:-1 tvg-id="A.us@SD",Alpha, the channel',
			'https://two/a.m3u8',
			'#EXTINF:-1,Bravo',
			'file:///etc/passwd',
			'#EXTINF:-1,Charlie',
			'concat:/etc/passwd',
			'#EXTINF:-1,Delta',
			'#EXTGRP:Sport',
			'http://three/d.ts'
		].join('\r\n')
	);
	assert.deepEqual(channels.map((c) => c.name), ['Alpha, the channel', 'Delta']);
	assert.deepEqual(channels[0], {
		key: 'a.us@sd|alpha, the channel',
		name: 'Alpha, the channel',
		groups: ['News'],
		logo: 'http://img/a,b.png',
		notes: ['Geo-blocked'],
		sources: [{ url: 'http://one/a.m3u8', userAgent: 'Agent=1', referrer: 'http://ref/' }, { url: 'https://two/a.m3u8' }]
	});
	assert.deepEqual(channels[1].groups, ['Sport']);
});

test('country codes', () => {
	assert.deepEqual(parseCountries('US, hu gb'), ['us', 'hu', 'uk']);
	assert.deepEqual(parseCountries('all'), ['all']);
	assert.equal(parseCountries('../x'), null);
	assert.equal(parseCountries(''), null);
});

test('ffmpeg may only use the network', () => {
	const args = inputArgs({ url: 'http://x' });
	assert.equal(args[args.indexOf('-protocol_whitelist') + 1].includes('file'), false);
});

test('variant choice keeps video and its own audio together', () => {
	const stream = (index: number, codec_type: string, extra = {}) => ({ index, codec_type, ...extra });
	const h264 = (height: number) => ({ codec_name: 'h264', pix_fmt: 'yuv420p', height });
	const data = {
		streams: [stream(0, 'video', h264(360)), stream(1, 'audio'), stream(2, 'video', h264(2160)), stream(3, 'audio'), stream(4, 'video', h264(1080)), stream(5, 'audio'), stream(6, 'data')],
		programs: [{ streams: [{ index: 0 }, { index: 1 }] }, { streams: [{ index: 2 }, { index: 3 }] }, { streams: [{ index: 4 }, { index: 5 }] }]
	};
	assert.deepEqual(pickStreams(data), { video: 4, audio: 5, copyVideo: true });
	assert.equal(pickStreams({ streams: [stream(0, 'video', { codec_name: 'mpeg2video', height: 576 })] })!.copyVideo, false);
	assert.deepEqual(pickStreams({ streams: [stream(0, 'audio')] }), { video: null, audio: 0, copyVideo: false });
	assert.equal(pickStreams({ streams: [] }), null);
});

test('quality is chosen before ffmpeg opens the stream', () => {
	const master = [
		'#EXTM3U',
		'#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="en",DEFAULT=YES,URI="audio/en.m3u8"',
		'#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"',
		'low.m3u8',
		'#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,CODECS="avc1.640033"',
		'uhd.m3u8',
		'#EXT-X-STREAM-INF:BANDWIDTH=7000000,RESOLUTION=1920x1080,CODECS="hvc1.1.6"',
		'hevc.m3u8',
		'#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028",AUDIO="aud"',
		'/full.m3u8'
	].join('\n');
	assert.deepEqual(pickVariant(master, 'https://host/a/master.m3u8'), { url: 'https://host/full.m3u8', audioUrl: 'https://host/a/audio/en.m3u8' });
	assert.equal(pickVariant('#EXTM3U\n#EXTINF:4,\nseg.ts', 'https://host/x.m3u8'), null);
	assert.equal(pickVariant('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nfile:///etc/passwd', 'https://host/x.m3u8'), null);
});

test('a hostile playlist line cannot stall the parser', () => {
	const start = Date.now();
	parseM3u(`#EXTINF:-1 ${'a'.repeat(2_000_000)},x\n#EXTINF:-1 ${'b'.repeat(7000)},y\nhttp://h/s`.repeat(3));
	assert.ok(Date.now() - start < 1000);
});

test('entries sharing a tvg-id stay separate channels', () => {
	const list = ['HD', 'SD', '4K'].map((q) => `#EXTINF:-1 tvg-id="espn.us",ESPN ${q}\nhttp://h/${q}`).join('\n');
	assert.equal(parseM3u(list).length, 3);
});

test('local network addresses are recognised', () => {
	for (const a of ['127.0.0.1', '192.168.1.1', '10.1.2.3', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1']) assert.equal(isLocalAddress(a), true, a);
	for (const a of ['8.8.8.8', '172.32.0.1', '2606:4700::1111']) assert.equal(isLocalAddress(a), false, a);
});
