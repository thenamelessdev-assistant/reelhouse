// Choosing between subtitle releases. Pure, covered by tests/unit/subtitles.test.ts.
import { open } from 'node:fs/promises';
import { normalise } from '../parse.ts';
import type { Candidate } from './types.ts';

const CHUNK = 65536;

/** OpenSubtitles' hash: file size plus the 64-bit sums of its first and last 64 KB. */
export async function movieHash(file: string): Promise<string> {
	const handle = await open(file, 'r');
	try {
		const { size } = await handle.stat();
		let sum = BigInt(size);
		const buffer = Buffer.alloc(CHUNK);
		for (const position of [0, Math.max(0, size - CHUNK)]) {
			buffer.fill(0);
			await handle.read(buffer, 0, CHUNK, position);
			for (let i = 0; i < CHUNK; i += 8) sum += buffer.readBigUInt64LE(i);
		}
		return BigInt.asUintN(64, sum).toString(16).padStart(16, '0');
	} finally {
		await handle.close();
	}
}

// Where a copy came from decides its timing far more than resolution or codec do.
const SOURCES: [RegExp, string][] = [
	[/\b(blu ?ray|b[dr]rip|remux)\b/, 'bluray'],
	[/\bweb( ?(dl|rip))?\b/, 'web'],
	[/\bhdtv\b/, 'tv'],
	[/\bdvd(rip)?\b/, 'dvd']
];
const sourceOf = (name: string) => SOURCES.find(([pattern]) => pattern.test(name))?.[1];

/** How likely a release name describes the same cut as the file. */
export function releaseScore(release: string, fileName: string): number {
	const a = normalise(release);
	const b = normalise(fileName.replace(/\.[a-z0-9]{2,4}$/i, ''));
	const words = new Set(a.split(' '));
	let score = b.split(' ').filter((w) => w.length > 1 && words.has(w)).length;
	const source = sourceOf(b);
	if (source && sourceOf(a)) score += sourceOf(a) === source ? 10 : -10;
	// The release group is the last dash-separated part of a scene name.
	const group = /-([a-z0-9]{2,12})(?:\[[^\]]*\])?(?:\.[a-z0-9]{2,4})?$/i.exec(fileName)?.[1]?.toLowerCase();
	if (group && words.has(group)) score += 15;
	return score;
}

export function rank(candidates: Candidate[], fileName: string): Candidate[] {
	const key = (c: Candidate) => [c.exact ? 1 : 0, c.hearingImpaired ? 0 : 1, releaseScore(c.release, fileName), c.downloads];
	return [...candidates].sort((a, b) => {
		const [x, y] = [key(a), key(b)];
		return y.map((n, i) => n - x[i]).find((d) => d !== 0) ?? 0;
	});
}
