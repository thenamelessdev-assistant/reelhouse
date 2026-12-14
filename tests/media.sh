#!/usr/bin/env bash
# Generates a tiny media library for tests: tests/media.sh <dir>
set -euo pipefail
dir="$1"
ff="${FFMPEG_PATH:-ffmpeg}"
make() { # output seconds video-codec audio-codec [extra args]
	local out="$1" seconds="$2" vcodec="$3" acodec="$4"
	shift 4
	mkdir -p "$(dirname "$out")"
	"$ff" -nostdin -v error -y -f lavfi -i "testsrc2=size=640x360:rate=24:duration=$seconds" -f lavfi -i "sine=frequency=440:duration=$seconds" \
		-c:v "$vcodec" -pix_fmt yuv420p -g 60 -c:a "$acodec" -shortest "$@" "$out"
}
make "$dir/movies/Direct Movie (2001)/Direct Movie (2001).mp4" 40 libx264 aac -movflags +faststart
make "$dir/movies/Matroska.Movie.2005.1080p.BluRay.x264.mkv" 40 libx264 aac
make "$dir/movies/Old Codec (1999).avi" 40 mpeg4 libmp3lame
printf '1\n00:00:01,000 --> 00:00:04,000\nHello from a sidecar \365\373\n' > "$dir/movies/Matroska.Movie.2005.1080p.BluRay.x264.hun.srt"
make "$dir/shows/Fake Show/Season 1/Fake Show S01E01.mkv" 12 libx264 aac
make "$dir/shows/Fake Show/Season 1/Fake Show S01E02.mkv" 12 libx264 aac
# Discs of one film, generic names in separate folders, and a season pack.
for f in "Split Film (2003)/Split.Film.2003.CD1.mp4" "Split Film (2003)/Split.Film.2003.CD2.mp4" "Folder One/movie.mp4" "Folder Two/movie.mp4"; do
	mkdir -p "$(dirname "$dir/movies/$f")"
	cp "$dir/movies/Direct Movie (2001)/Direct Movie (2001).mp4" "$dir/movies/$f"
done
mkdir -p "$dir/shows/Packed.Show.S02.1080p.WEB-DL"
cp "$dir/shows/Fake Show/Season 1/Fake Show S01E01.mkv" "$dir/shows/Packed.Show.S02.1080p.WEB-DL/Packed_Show_S02E01.mkv"
# Live TV sources served by the stub: browser-friendly video and an old broadcast codec.
make "$dir/iptv/h264.ts" 60 libx264 ac3
make "$dir/iptv/mpeg2.ts" 60 mpeg2video mp2
printf 'not a video' > "$dir/movies/Broken Movie (2010).mkv"
