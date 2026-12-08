/** What this browser says it can decode, in ffprobe codec names. */
export function capabilities() {
	const video = document.createElement('video');
	const can = (type: string) => video.canPlayType(type) !== '';
	const pick = (table: Record<string, string>) => Object.entries(table).filter(([, type]) => can(type)).map(([name]) => name);
	return {
		containers: pick({ mp4: 'video/mp4', webm: 'video/webm' }),
		video: pick({
			h264: 'video/mp4; codecs="avc1.640029"',
			hevc: 'video/mp4; codecs="hvc1.1.6.L120.90"',
			vp8: 'video/webm; codecs="vp8"',
			vp9: 'video/webm; codecs="vp9"',
			av1: 'video/mp4; codecs="av01.0.08M.08"'
		}),
		audio: pick({
			aac: 'audio/mp4; codecs="mp4a.40.2"',
			mp3: 'audio/mpeg',
			opus: 'audio/webm; codecs="opus"',
			vorbis: 'audio/webm; codecs="vorbis"',
			flac: 'audio/flac',
			ac3: 'audio/mp4; codecs="ac-3"',
			eac3: 'audio/mp4; codecs="ec-3"'
		})
	};
}
