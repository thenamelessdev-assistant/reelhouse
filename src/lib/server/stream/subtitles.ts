import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { config, ensureDir } from '../config.ts';
import { all } from '../db.ts';
import { SUBTITLE_EXTENSIONS, subtitleTags, VIDEO_EXTENSIONS } from '../parse.ts';
import { inputArg, TEXT_SUBTITLES, type MediaInfo } from '../probe.ts';

const exec = promisify(execFile);

export interface Subtitle {
	id: string; // "e<stream index>" embedded, "x<n>" external file
	language: string;
	label: string;
	forced: boolean;
	image: boolean; // bitmap subtitles can only be burned in
	index?: number;
	file?: string;
}

const describe = (language: string, title: string, forced: boolean, sdh = false) =>
	[title || language.toUpperCase() || 'Unknown', forced && 'Forced', sdh && 'SDH'].filter(Boolean).join(' · ');

async function external(video: string): Promise<Subtitle[]> {
	const { dir, name } = path.parse(video);
	const siblings = await readdir(dir).catch(() => [] as string[]);
	const onlyVideo = siblings.filter((f) => VIDEO_EXTENSIONS.has(path.extname(f).toLowerCase())).length === 1;
	const candidates: { file: string; suffix: string }[] = [];
	const add = (folder: string, entries: string[], loose: boolean) => {
		for (const entry of entries) {
			if (!SUBTITLE_EXTENSIONS.has(path.extname(entry).toLowerCase())) continue;
			const base = path.parse(entry).name;
			const matches = base.toLowerCase() === name.toLowerCase() || base.toLowerCase().startsWith(`${name.toLowerCase()}.`);
			if (matches) candidates.push({ file: path.join(folder, entry), suffix: base.slice(name.length) });
			else if (loose) candidates.push({ file: path.join(folder, entry), suffix: base });
		}
	};
	add(dir, siblings, false);
	for (const sub of siblings.filter((f) => /^(subs|subtitles)$/i.test(f))) {
		add(path.join(dir, sub), await readdir(path.join(dir, sub)).catch(() => []), onlyVideo);
	}
	candidates.sort((a, b) => a.file.localeCompare(b.file));
	return candidates.map(({ file, suffix }, n) => {
		const tags = subtitleTags(suffix);
		return { id: `x${n}`, language: tags.language, label: `${describe(tags.language, '', tags.forced, tags.sdh)} (${path.extname(file).slice(1)})`, forced: tags.forced, image: false, file };
	});
}

/** Fetched for this video and kept in the config folder. */
const downloaded = (fileId: number): Subtitle[] =>
	all<{ id: number; name: string; language: string; hearing_impaired: number }>('SELECT * FROM downloaded_subtitles WHERE file_id = ? ORDER BY id DESC', fileId).map((d) => ({
		id: `d${d.id}`,
		language: d.language,
		label: `${describe(d.language, '', false, !!d.hearing_impaired)} (downloaded)`,
		forced: false,
		image: false,
		file: path.join(config.configDir, 'subtitles', d.name)
	}));

export async function listSubtitles(video: string, info: MediaInfo, fileId: number): Promise<Subtitle[]> {
	return [
		...info.subtitles.map((s) => ({
			id: `e${s.index}`,
			language: s.language,
			label: describe(s.language, s.title, s.forced),
			forced: s.forced,
			image: !TEXT_SUBTITLES.has(s.codec),
			index: s.index
		})),
		...(await external(video)),
		...downloaded(fileId)
	];
}

const LEGACY: Record<string, string> = {
	hun: 'windows-1250', cze: 'windows-1250', pol: 'windows-1250', rum: 'windows-1250', slo: 'windows-1250', slv: 'windows-1250', hrv: 'windows-1250',
	rus: 'windows-1251', bul: 'windows-1251', ukr: 'windows-1251', srp: 'windows-1251',
	gre: 'windows-1253', tur: 'windows-1254', heb: 'windows-1255', ara: 'windows-1256'
};

/** Many .srt files are not UTF-8; guess the legacy code page from the language tag. */
export function decodeText(data: Buffer, language: string): string {
	if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
	if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(data);
	} catch {
		return new TextDecoder(LEGACY[language] ?? 'windows-1252').decode(data);
	}
}

const converting = new Map<string, Promise<void>>();

/** Converts to WebVTT once and returns the cached file. */
export async function toVtt(video: string, subtitle: Subtitle): Promise<string> {
	const source = subtitle.file ?? video;
	const { mtimeMs } = await stat(source);
	const dir = ensureDir(path.join(config.cacheDir, 'subtitles'));
	const key = Buffer.from(`${source}|${subtitle.id}|${mtimeMs}`);
	const target = path.join(dir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.vtt`);
	if (existsSync(target)) return target;
	let job = converting.get(target);
	if (!job) {
		job = convert(source, video, subtitle, target).finally(() => converting.delete(target));
		converting.set(target, job);
	}
	await job;
	return target;
}

async function convert(source: string, video: string, subtitle: Subtitle, target: string) {
	const unique = `${target}.${process.hrtime.bigint()}`;
	let input = source;
	const temp = `${unique}${subtitle.file ? path.extname(subtitle.file).toLowerCase() : ''}.in`;
	try {
		if (subtitle.file) {
			if ((await stat(source)).size > 20 * 1024 * 1024) throw new Error('Subtitle file is too large');
			await writeFile(temp, decodeText(await readFile(source), subtitle.language));
			input = temp;
		}
		const format = subtitle.file ? ['-f', { '.srt': 'srt', '.vtt': 'webvtt', '.ass': 'ass', '.ssa': 'ass' }[path.extname(subtitle.file).toLowerCase()]!] : [];
		const map = subtitle.file ? '0:s:0' : `0:${subtitle.index}`;
		await exec(config.ffmpeg, ['-nostdin', '-v', 'error', ...format, '-i', inputArg(input), '-map', map, '-f', 'webvtt', '-y', unique], { timeout: 20 * 60_000 });
		await rename(unique, target);
	} finally {
		await rm(temp, { force: true });
		await rm(unique, { force: true });
	}
}
