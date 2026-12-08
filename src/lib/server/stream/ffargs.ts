import type { MediaInfo } from '../probe.ts';
import { inputArg } from '../probe.ts';
import { SEGMENT_SECONDS } from './decide.ts';

export type Accel = 'none' | 'vaapi' | 'nvenc';

export interface Job {
	file: string;
	info: MediaInfo;
	mode: 'remux' | 'transcode';
	audioIndex: number | null;
	quality: number | null;
	burnIndex: number | null;
	accel: Accel;
}

const BITRATE: Record<number, number> = { 2160: 20_000, 1080: 8_000, 720: 4_000, 480: 1_800, 360: 900 };

export const VAAPI_DEVICE = process.env.VAAPI_DEVICE || '/dev/dri/renderD128';

export function ffmpegArgs(job: Job, cuts: number[], start: number, outputPattern: string): string[] {
	const { info, mode } = job;
	const at = cuts[start];
	const args = ['-nostdin', '-hide_banner', '-loglevel', 'error'];
	if (mode === 'transcode' && job.accel === 'vaapi') args.push('-vaapi_device', VAAPI_DEVICE);
	if (at > 0) {
		// Stream copy begins on a keyframe. ffmpeg backs up ~0.13s when seeking streams with B-frames, so aim past it.
		if (mode === 'remux') args.push('-noaccurate_seek', '-ss', (at + 0.25).toFixed(3));
		else args.push('-ss', at.toFixed(3));
	}
	// Keep source timestamps so every restart lines up with the playlist.
	args.push('-copyts', '-start_at_zero', '-i', inputArg(job.file));

	const videoMap = info.video ? `0:${info.video.index}` : null;
	if (mode === 'remux') {
		args.push('-map', videoMap!, '-c:v', 'copy');
	} else if (videoMap) {
		const source = info.video!.height;
		const height = Math.min(job.quality ?? 1080, source || 1080);
		const filters: string[] = [];
		if (info.video!.hdr) {
			filters.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
		}
		filters.push(`scale=-2:trunc(min(${height}\\,ih)/2)*2`, job.accel === 'vaapi' ? 'format=nv12,hwupload' : 'format=yuv420p');
		if (job.burnIndex !== null) {
			args.push('-filter_complex', `[0:${info.video!.index}][0:${job.burnIndex}]overlay=x=(W-w)/2:y=H-h:eof_action=pass,${filters.join(',')}[v]`, '-map', '[v]');
		} else {
			args.push('-map', videoMap, '-vf', filters.join(','));
		}
		const rate = BITRATE[QUALITY_STEP(height)];
		if (job.accel === 'vaapi') args.push('-c:v', 'h264_vaapi', '-b:v', `${rate}k`, '-maxrate', `${rate}k`);
		else if (job.accel === 'nvenc') args.push('-c:v', 'h264_nvenc', '-preset', 'p4', '-b:v', `${rate}k`, '-maxrate', `${rate}k`, '-forced-idr', '1');
		else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`);
		args.push('-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SECONDS})`);
	}

	if (job.audioIndex !== null) {
		const codec = info.audio.find((a) => a.index === job.audioIndex)?.codec;
		args.push('-map', `0:${job.audioIndex}`);
		if (mode === 'remux' && (codec === 'aac' || codec === 'mp3')) args.push('-c:a', 'copy');
		else args.push('-c:a', 'aac', '-ac', '2', '-b:a', '192k');
	}

	// The segment muxer counts from the first packet of this run, not from the copied timestamps.
	const later = cuts.slice(start + 1).map((t) => (t - at).toFixed(3));
	args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '2048', '-avoid_negative_ts', 'disabled');
	args.push('-f', 'segment', '-segment_format', 'mpegts', '-segment_start_number', String(start));
	if (later.length) args.push('-segment_times', later.join(','), '-segment_time_delta', '0.05');
	else args.push('-segment_time', '86400');
	args.push('-segment_list', 'pipe:1', '-segment_list_type', 'flat', outputPattern);
	return args;
}

function QUALITY_STEP(height: number) {
	return height > 1080 ? 2160 : height > 720 ? 1080 : height > 480 ? 720 : height > 360 ? 480 : 360;
}
