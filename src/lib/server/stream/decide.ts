// Direct play only: the file is served as it is, so the browser must understand all of it.
import type { MediaInfo } from '../probe.ts';

export interface Capabilities {
	containers: string[]; // "mp4", "webm", "mkv"
	video: string[]; // ffprobe codec names
	audio: string[];
}

export function container(file: string): string {
	const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
	return ext === 'm4v' || ext === 'mov' ? 'mp4' : ext;
}

// Browsers decode 8-bit 4:2:0 H.264; 10-bit and 4:4:4 variants fail in most of them.
const plainPixels = (info: MediaInfo) => ['yuv420p', 'yuvj420p'].includes(info.video?.pixelFormat ?? '');

/** Why the browser cannot play this file as it is, or null if it can. A <video> element only plays the first audio track. */
export function unplayable(file: string, info: MediaInfo, caps: Capabilities): string | null {
	const video = info.video;
	const audio = info.audio[0];
	if (!video) return 'This file has no playable video.';
	if (!caps.containers.includes(container(file))) return `Your browser cannot play ${container(file).toUpperCase()} files.`;
	if (!caps.video.includes(video.codec) || (video.codec === 'h264' && !plainPixels(info))) return `Your browser cannot play this video (${video.codec}${video.pixelFormat ? `, ${video.pixelFormat}` : ''}).`;
	if (audio && !caps.audio.includes(audio.codec)) return `Your browser cannot play this audio (${audio.codec}).`;
	return null;
}
