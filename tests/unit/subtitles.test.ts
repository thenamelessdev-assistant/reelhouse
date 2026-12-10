import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { shortLanguage } from '../../src/lib/server/parse.ts';
import { parseLanguages } from '../../src/lib/server/subtitles/fetch.ts';
import { movieHash, rank } from '../../src/lib/server/subtitles/match.ts';
import type { Candidate } from '../../src/lib/server/subtitles/types.ts';

test('movie hash', async () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'hash-'));
	const file = path.join(dir, 'a.bin');
	const data = Buffer.alloc(200_000);
	data.writeBigUInt64LE(5n, 0);
	data.writeBigUInt64LE(0xffffffffffffffffn, data.length - 8); // wraps around
	writeFileSync(file, data);
	assert.equal(await movieHash(file), (200_000 + 5 - 1).toString(16).padStart(16, '0'));
	rmSync(dir, { recursive: true });
});

test('releases matching the file come first', () => {
	const make = (release: string, extra: Partial<Candidate> = {}): Candidate => ({ provider: 'opensubtitles', id: release, release, exact: false, hearingImpaired: false, downloads: 0, ...extra });
	const file = 'Heat.1995.1080p.BluRay.x264-GRP.mkv';
	const order = rank([make('Heat 1995 WEB-DL', { downloads: 999 }), make('Heat.1995.720p.BluRay.x264-GRP'), make('Heat.1995.BluRay-OTHER'), make('SDH BluRay GRP', { hearingImpaired: true })], file);
	assert.deepEqual(order.map((c) => c.release), ['Heat.1995.720p.BluRay.x264-GRP', 'SDH BluRay GRP', 'Heat.1995.BluRay-OTHER', 'Heat 1995 WEB-DL']);
	assert.equal(rank([make('Heat.1995.720p.BluRay.x264-GRP'), make('anything', { exact: true })], file)[0].exact, true);
});

test('language settings', () => {
	assert.deepEqual(parseLanguages('en, HU de'), ['eng', 'hun', 'ger']);
	assert.equal(parseLanguages('english, x!'), null);
	assert.equal(parseLanguages(''), null);
	assert.equal(shortLanguage('hun'), 'hu');
	for (const code of ['sk', 'slk', 'hr', 'bg', 'el', 'ell', 'he', 'uk', 'sr', 'vi', 'th', 'id', 'fa', 'et']) assert.ok(parseLanguages(code), code);
	assert.equal(shortLanguage(parseLanguages('slk')![0]), 'sk');
});
