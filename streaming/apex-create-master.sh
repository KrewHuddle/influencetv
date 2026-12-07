#!/usr/bin/env bash
# Build the HLS master playlist for a live ingest, then notify the API.
# Invoked by nginx exec_publish with the stream key as $1.
# Install to /usr/local/bin/apex-create-master.sh (chmod +x).
set -euo pipefail

NAME="${1:?stream key required}"
HLS_DIR="/var/www/hls/${NAME}"
API_BASE="${API_BASE:-http://127.0.0.1:3000}"

mkdir -p "${HLS_DIR}"

# "vod" (linear playout) airs a two-rung ladder; live ingest airs three.
MODE="${2:-live}"
{
  echo "#EXTM3U"
  echo "#EXT-X-VERSION:3"
  if [ "${MODE}" != "vod" ]; then
    echo "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1920x1080"
    echo "1080p/index.m3u8"
  fi
  echo "#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720"
  echo "720p/index.m3u8"
  echo "#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=854x480"
  echo "480p/index.m3u8"
} > "${HLS_DIR}/master.m3u8"

# Tell the API the master playlist is ready (publishes hls_output_url). Playout
# publishes its own URL, and its stream name is a slug, not a stream key.
if [ "${MODE}" != "vod" ]; then
  curl -fsS -X POST "${API_BASE}/api/streams/ready/${NAME}" >/dev/null 2>&1 || true
fi
