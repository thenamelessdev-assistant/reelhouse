#!/usr/bin/env bash
# The install path from the README, against a real container: up, set up, drop files in, play.
set -euo pipefail
trap 'echo "failed at line $LINENO: $BASH_COMMAND"' ERR
cd "$(dirname "$0")/.."
base=http://127.0.0.1:8097
jar=$(mktemp)
trap 'docker compose logs --no-color | tail -60; docker compose down -v' EXIT

docker compose up -d --build --wait
test -d media/movies && test -d media/shows
test "$(stat -c %u media/movies)" = 1000

post() { curl -fsS -b "$jar" -c "$jar" -H "origin: $base" -H 'accept: text/html' -o /dev/null -w '%{http_code}' "$@"; }
test "$(post --data 'username=smoke&password=smoketest123&confirm=smoketest123' "$base/setup?/account")" = 303
test "$(post --data 'movies=on&movies_path=/media/movies&shows=on&shows_path=/media/shows' "$base/setup?/library")" = 303

# Copy files in after setup, as a user would, and let the folder watcher find them.
tmp=$(mktemp -d)
docker compose exec -T -u 1000 reelhouse sh -c '
	ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=20 -f lavfi -i sine=duration=20 -c:v libx264 -pix_fmt yuv420p -c:a ac3 -shortest "/media/movies/Smoke Remux (2001).mkv"
	ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=20 -f lavfi -i sine=duration=20 -c:v mpeg4 -c:a libmp3lame -shortest "/media/movies/Smoke Transcode (2002).avi"
'

titles() { curl -fsS -b "$jar" "$base/search?q=Smoke" | grep -oE 'href="/item/[0-9]+"' | grep -oE '[0-9]+' | sort -u; }
for _ in $(seq 60); do [ "$(titles | wc -l)" = 2 ] && break; sleep 2; done
test "$(titles | wc -l)" = 2

for id in $(titles); do
	response=$(curl -fsS -b "$jar" -H "origin: $base" -H 'content-type: application/json' \
		--data '{"caps":{"containers":["mp4"],"video":["h264"],"audio":["aac"]}}' "$base/api/play/$id")
	url=$(node -pe 'JSON.parse(process.argv[1]).url' "$response")
	curl -fsS -b "$jar" "$base${url%index.m3u8}1.ts" -o "$tmp/segment.ts"
	test "$(stat -c %s "$tmp/segment.ts")" -gt 10000
	echo "played item $id: $(node -pe 'JSON.parse(process.argv[1]).mode' "$response")"
done

# Data survives a restart.
docker compose restart
# --wait can see the pre-restart "healthy" state, so ask the server itself.
curl -fsS --retry 30 --retry-delay 1 --retry-all-errors "$base/api/health"
echo
found=$(titles | wc -l)
echo "titles after restart: $found"
test "$found" = 2
# Password recovery works inside the container and signs the user out.
docker compose exec -T -u 1000 reelhouse node reset-password.js smoke | grep "New password" >/dev/null
test "$(curl -s -b "$jar" -o /dev/null -w '%{http_code}' "$base/api/scan")" = 401
echo "Docker smoke test passed"
