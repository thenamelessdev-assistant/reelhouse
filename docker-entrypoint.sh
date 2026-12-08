#!/bin/sh
# Prepares folders as root, then drops to PUID:PGID.
set -e

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"

if [ "$(id -u)" != "0" ]; then
	exec "$@"
fi

mkdir -p /config /cache /media
chown -R "$PUID:$PGID" /config /cache

# First start with an empty media folder: create the default layout, owned by the user.
# Existing media is never touched.
if [ -z "$(ls -A /media 2>/dev/null)" ]; then
	mkdir -p /media/movies /media/shows 2>/dev/null && chown "$PUID:$PGID" /media /media/movies /media/shows 2>/dev/null || true
fi

# Join whatever groups own the GPU devices so hardware transcoding can open them.
groups="$PGID"
for device in /dev/dri/*; do
	[ -c "$device" ] && groups="$groups,$(stat -c %g "$device")"
done

exec setpriv --reuid="$PUID" --regid="$PGID" --groups="$groups" "$@"
