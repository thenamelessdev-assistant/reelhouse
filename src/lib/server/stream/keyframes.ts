import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { config } from '../config.ts';
import { get, run } from '../db.ts';
import { inputArg } from '../probe.ts';

function read(file: string): Promise<number[]> {
	return new Promise((resolve, reject) => {
		// Reads packet headers only (no decoding), but still walks the whole file.
		const proc = spawn(config.ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags:format=start_time', '-of', 'compact=p=1:nk=0', inputArg(file)]);
		const times: number[] = [];
		let start = 0;
		const timer = setTimeout(() => proc.kill('SIGKILL'), 120_000);
		createInterface({ input: proc.stdout }).on('line', (line) => {
			const time = /(?:^|\|)pts_time=([\d.-]+)/.exec(line);
			if (time && /\|flags=K/.test(line)) times.push(Number(time[1]));
			const s = /^format\|.*start_time=([\d.-]+)/.exec(line);
			if (s) start = Number(s[1]) || 0;
		});
		proc.on('error', reject);
		proc.on('close', (code) => {
			clearTimeout(timer);
			if (code !== 0) return reject(new Error('Could not index keyframes'));
			resolve(times.map((t) => Math.round((t - start) * 1000) / 1000).filter((t) => t >= 0).sort((a, b) => a - b));
		});
	});
}

const pending = new Map<number, Promise<number[]>>();

export async function keyframes(fileId: number, file: string): Promise<number[]> {
	const cached = get<{ keyframes: string | null }>('SELECT keyframes FROM files WHERE id = ?', fileId)?.keyframes;
	if (cached) return JSON.parse(cached);
	let job = pending.get(fileId);
	if (!job) {
		job = read(file).finally(() => pending.delete(fileId));
		pending.set(fileId, job);
	}
	const result = await job;
	run('UPDATE files SET keyframes = ? WHERE id = ?', JSON.stringify(result), fileId);
	return result;
}
