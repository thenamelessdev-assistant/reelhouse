import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { config, ensureDir } from './config.ts';
import { inputArg } from './probe.ts';
import { fetchSafe } from './metadata/http.ts';

const exec = promisify(execFile);

export const imageDir = () => ensureDir(path.join(config.configDir, 'images'));

const nameFor = (key: string, ext: string) => createHash('sha256').update(key).digest('hex').slice(0, 32) + ext;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

/** Downloads once and returns the stored file name, or null if the image is unavailable. */
export async function downloadImage(url: string | null | undefined): Promise<string | null> {
	if (!url) return null;
	for (const ext of Object.values(EXTENSIONS)) {
		const cached = nameFor(url, ext);
		if (existsSync(path.join(imageDir(), cached))) return cached;
	}
	try {
		const response = await fetchSafe(url);
		const ext = EXTENSIONS[response.headers.get('content-type')?.split(';')[0] ?? ''];
		if (!response.ok || !ext) return null;
		const data = Buffer.from(await response.arrayBuffer());
		if (data.length > 20 * 1024 * 1024) return null;
		const name = nameFor(url, ext);
		const target = path.join(imageDir(), name);
		await writeFile(`${target}.part`, data);
		await rename(`${target}.part`, target);
		return name;
	} catch {
		return null;
	}
}

export async function importImage(file: string): Promise<string | null> {
	try {
		const { mtimeMs, size } = await stat(file);
		const name = nameFor(`${file}:${mtimeMs}:${size}`, path.extname(file).toLowerCase().replace('.jpeg', '.jpg'));
		const target = path.join(imageDir(), name);
		if (!existsSync(target)) await copyFile(file, target);
		return name;
	} catch {
		return null;
	}
}

/** A frame from the video, used when no artwork exists. */
export async function frameGrab(file: string, duration: number): Promise<string | null> {
	const name = nameFor(`frame:${file}`, '.jpg');
	const target = path.join(imageDir(), name);
	if (existsSync(target)) return name;
	try {
		await exec(config.ffmpeg, ['-nostdin', '-v', 'error', '-ss', String(Math.floor(duration * 0.2)), '-i', inputArg(file), '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2', '-y', target], {
			timeout: 60_000
		});
		return existsSync(target) ? name : null;
	} catch {
		await rm(target, { force: true });
		return null;
	}
}
