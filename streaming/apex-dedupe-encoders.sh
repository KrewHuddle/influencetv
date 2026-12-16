#!/usr/bin/env bash
# Keep exactly one encoder per channel.
#
# Each channel has two ffmpeg processes: the playout engine's publisher
# (… -f flv rtmp://localhost/vod/<slug>) and nginx-rtmp's exec_push ladder
# (ffmpeg -i rtmp://localhost/vod/<slug> … /var/www/hls/<slug>/…). A deploy
# that reloads nginx and restarts playout can leave the old copies running.
# Two ladders then write the same index.m3u8 in turn, its sequence numbers
# jump back and forth, and players buffer (seen 2026-12-16 on Roku).
# For each channel and each kind, this stops every copy but the newest.
set -u
newest_first() { # pids, newest first (fewest seconds running)
  for p in "$@"; do echo "$(ps -o etimes= -p "$p" 2>/dev/null | tr -d ' ' || echo 999999999) $p"; done | sort -n | awk '{print $2}'
}
killed=0
for kind in ladder publisher; do
  declare -A seen=()
  for pid in $(pgrep -x ffmpeg || true); do
    args=$(tr '\0' ' ' < /proc/$pid/cmdline 2>/dev/null) || continue
    if [ "$kind" = ladder ]; then
      slug=$(echo "$args" | grep -oP -- '-i rtmp://localhost/vod/\K[^ ]+' || true)
    else
      echo "$args" | grep -q -- '-i rtmp://localhost/vod/' && continue
      slug=$(echo "$args" | grep -oP 'rtmp://localhost/vod/\K[^ ]+$|rtmp://localhost/vod/\K[^ ]+(?= )' | tail -1 || true)
    fi
    [ -n "$slug" ] && seen[$slug]="${seen[$slug]:-} $pid"
  done
  for slug in "${!seen[@]}"; do
    set -- ${seen[$slug]}
    [ $# -le 1 ] && continue
    keep=$(newest_first "$@" | head -1)
    for pid in "$@"; do
      [ "$pid" = "$keep" ] && continue
      echo "Stopping extra $kind for $slug (pid $pid, keeping $keep)"
      kill -9 "$pid" 2>/dev/null && killed=$((killed + 1))
    done
  done
  unset seen
done
echo "Duplicate encoders stopped: $killed"
