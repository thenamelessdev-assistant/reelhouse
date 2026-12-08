// Picks the cheapest way a given browser can play a given file.
import type { AudioTrack, MediaInfo } from '../probe.ts';

export interface Capabilities {
	containers: string[]; // "mp4", "webm", "mkv"
	video: string[]; // ffprobe codec names
	audio: string[];
}

export type PlayMode = 'direct' | 'remux' | 'transcode';
export const QUALITIES = [2160, 1080, 720, 480, 360] as const;

export function container(file: string): string {
	const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
	return ext === 'm4v' || ext === 'mov' ? 'mp4' : ext;
}

// Browsers decode 8-bit 4:2:0 H.264; 10-bit and 4:4:4 variants fail in most of them.
const plainPixels = (info: MediaInfo) => ['yuv420p', 'yuvj420p'].includes(info.video?.pixelFormat ?? '');

export function pickAudio(info: MediaInfo, preferred: string, requested: number | null): AudioTrack | null {
	return (
		info.audio.find((a) => a.index === requested) ??
		(preferred ? info.audio.find((a) => a.language === preferred) : undefined) ??
		info.audio.find((a) => a.default) ??
		info.audio[0] ??
		null
	);
}

export function decide(options: {
	file: string;
	info: MediaInfo;
	caps: Capabilities;
	audio: AudioTrack | null;
	quality: number | null; // null = original
	burnSubtitle: boolean;
}): PlayMode {
	const { file, info, caps, audio, quality, burnSubtitle } = options;
	const video = info.video;
	if (burnSubtitle || !video || (quality !== null && quality < video.height)) return 'transcode';
	const videoOk = caps.video.includes(video.codec) && (video.codec !== 'h264' || plainPixels(info));
	const audioOk = !audio || caps.audio.includes(audio.codec);
	// A <video> element cannot switch audio tracks, so direct play only serves the first one.
	const firstAudio = !audio || audio.index === info.audio[0]?.index;
	if (videoOk && audioOk && firstAudio && caps.containers.includes(container(file))) return 'direct';
	// Stream-copy seeking is only frame-exact for these containers (MPEG-TS lands a keyframe late).
	if (video.codec === 'h264' && plainPixels(info) && ['mkv', 'mp4'].includes(container(file))) return 'remux';
	return 'transcode';
}

export const SEGMENT_SECONDS = 6;

/** Segment start times. With keyframes (stream copy) cuts can only happen on them. */
export function boundaries(duration: number, keyframes: number[] | null): number[] {
	const cuts = [0];
	if (keyframes) {
		for (const k of keyframes) if (k - cuts[cuts.length - 1] >= SEGMENT_SECONDS && duration - k > 0.5) cuts.push(k);
	} else {
		for (let t = SEGMENT_SECONDS; duration - t > 0.5; t += SEGMENT_SECONDS) cuts.push(t);
	}
	return cuts;
}

export function playlist(cuts: number[], duration: number): string {
	const lengths = cuts.map((start, i) => Math.max((cuts[i + 1] ?? duration) - start, 0.1));
	return [
		'#EXTM3U',
		'#EXT-X-VERSION:3',
		`#EXT-X-TARGETDURATION:${Math.ceil(lengths.reduce((a, b) => Math.max(a, b), 0))}`,
		'#EXT-X-MEDIA-SEQUENCE:0',
		'#EXT-X-PLAYLIST-TYPE:VOD',
		...lengths.flatMap((l, i) => [`#EXTINF:${l.toFixed(6)},`, `${i}.ts`]),
		'#EXT-X-ENDLIST',
		''
	].join('\n');
}
