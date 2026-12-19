#!/bin/bash
# nginx-rtmp exec_record_done: a live feed's recording is finished.
# Hand it to the replay spool; the transcode worker keeps only recordings of
# live shopping shows (Haggle TV replays) and deletes the rest.
# $1 = recorded file path, $2 = stream name (stream key).
set -e
src="$1"
key="$2"
[ -f "$src" ] || exit 0
mkdir -p /var/rec/done
mv "$src" "/var/rec/done/${key}__$(basename "$src")"
