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
	ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=20 -f lavfi -i sine=duration=20 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart "/media/movies/Smoke Direct (2001).mp4"
	ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=20 -f lavfi -i sine=duration=20 -c:v mpeg4 -c:a libmp3lame -shortest "/media/movies/Smoke Unplayable (2002).avi"
'

titles() { curl -fsS -b "$jar" "$base/search?q=Smoke" | grep -oE 'href="/item/[0-9]+"' | grep -oE '[0-9]+' | sort -u; }
for _ in $(seq 60); do [ "$(titles | wc -l)" = 2 ] && break; sleep 2; done
test "$(titles | wc -l)" = 2

# Direct play only: the mp4 streams as it is, the avi is refused with a clear message.
caps='{"caps":{"containers":["mp4"],"video":["h264"],"audio":["aac"]}}'
play() { curl -sS -b "$jar" -H "origin: $base" -H 'content-type: application/json' --data "$caps" -w '\n%{http_code}' "$base/api/play/$1"; }
for id in $(titles); do
	out=$(play "$id")
	code=${out##*$'\n'}
	body=${out%$'\n'*}
	if [ "$code" = 200 ]; then
		url=$(node -pe 'JSON.parse(process.argv[1]).url' "$body")
		curl -fsS -b "$jar" -r 0-99999 "$base$url" -o "$tmp/direct.bin"
		test "$(stat -c %s "$tmp/direct.bin")" -gt 10000
		echo "direct play item $id"
	else
		test "$code" = 422
		echo "$body" | grep -q 'cannot play'
		echo "refused item $id: $body"
	fi
done

# Live restreaming with the image's own ffmpeg, from a playlist served inside the container.
docker compose exec -T -u 1000 reelhouse sh -c 'ffmpeg -v error -f lavfi -i testsrc2=size=640x360:rate=24:duration=60 -f lavfi -i sine=duration=60 -c:v libx264 -g 48 -pix_fmt yuv420p -c:a ac3 -shortest /tmp/live.ts'
docker compose exec -d -u 1000 reelhouse node -e '
	const http = require("http"), fs = require("fs");
	http.createServer((q, r) => {
		if (q.url === "/list.m3u") return r.end("#EXTM3U\n#EXTINF:-1,Smoke Channel\nhttp://127.0.0.1:9999/live.ts\n");
		fs.createReadStream("/tmp/live.ts").pipe(r);
	}).listen(9999);
'
sleep 2
test "$(post --data 'enabled=on&source=url&url=http://127.0.0.1:9999/list.m3u' "$base/admin/livetv?/save")" = 200
channel=$(curl -fsS -b "$jar" "$base/live" | grep -oE 'href="/live/[0-9]+"' | grep -oE '[0-9]+' | head -1)
live=$(curl -fsS -b "$jar" -H "origin: $base" -H 'content-type: application/json' --data '{"viewer":"smoke-viewer"}' "$base/api/live/$channel")
url=$(node -pe 'JSON.parse(process.argv[1]).url' "$live")
segment=$(curl -fsS -b "$jar" "$base$url" | grep -m1 '\.ts$')
curl -fsS -b "$jar" "$base${url%index.m3u8}$segment" -o "$tmp/live-segment.ts"
test "$(stat -c %s "$tmp/live-segment.ts")" -gt 10000
echo "played live channel"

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
