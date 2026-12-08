import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.ts';
import { languageCode } from './parse.ts';

const exec = promisify(execFile);

export interface AudioTrack {
	index: number;
	codec: string;
	channels: number;
	language: string;
	title: string;
	default: boolean;
}

export interface SubtitleTrack {
	index: number;
	codec: string;
	language: string;
	title: string;
	forced: boolean;
	default: boolean;
}

export interface MediaInfo {
	container: string;
	duration: number;
	bitrate: number;
	video: { index: number; codec: string; profile: string; pixelFormat: string; width: number; height: number; hdr: boolean; duration?: number } | null;
	audio: AudioTrack[];
	subtitles: SubtitleTrack[];
}

export const TEXT_SUBTITLES = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

/** Accepts "12.5" or Matroska's "00:00:12.500000000". */
const seconds = (value: string | undefined) => String(value ?? '').split(':').reduce((total, part) => total * 60 + Number(part), 0) || 0;

/** How long there is picture: trailing audio would otherwise promise segments that never exist. */
export const playableDuration = (info: MediaInfo) => Math.min(info.duration, info.video?.duration || info.duration);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toMediaInfo(data: any): MediaInfo {
	const streams = data.streams ?? [];
	const video = streams.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
	return {
		container: String(data.format?.format_name ?? ''),
		duration: Number(data.format?.duration) || 0,
		bitrate: Number(data.format?.bit_rate) || 0,
		video: video
			? {
					index: video.index,
					codec: video.codec_name ?? '',
					profile: video.profile ?? '',
					pixelFormat: video.pix_fmt ?? '',
					width: video.width ?? 0,
					height: video.height ?? 0,
					hdr: ['smpte2084', 'arib-std-b67'].includes(video.color_transfer),
					duration: seconds(video.duration ?? video.tags?.DURATION)
				}
			: null,
		audio: streams
			.filter((s: any) => s.codec_type === 'audio')
			.map((s: any) => ({
				index: s.index,
				codec: s.codec_name ?? '',
				channels: s.channels ?? 2,
				language: languageCode(s.tags?.language),
				title: s.tags?.title ?? '',
				default: !!s.disposition?.default
			})),
		subtitles: streams
			.filter((s: any) => s.codec_type === 'subtitle')
			.map((s: any) => ({
				index: s.index,
				codec: s.codec_name ?? '',
				language: languageCode(s.tags?.language),
				title: s.tags?.title ?? '',
				forced: !!s.disposition?.forced,
				default: !!s.disposition?.default
			}))
	};
}

// "file:" stops ffmpeg treating odd file names as protocols or options.
export const inputArg = (file: string) => `file:${file}`;

export async function probe(file: string): Promise<MediaInfo> {
	const { stdout } = await exec(config.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', inputArg(file)], {
		maxBuffer: 16 * 1024 * 1024,
		timeout: 60_000
	});
	return toMediaInfo(JSON.parse(stdout));
}
