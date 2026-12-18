#!/bin/sh
# Shop agent (mini-PC/Raspberry/any Linux machine on the same network as the camera). Cameras are NOT exposed outwards.
# Every 3 s asks ALPARTA "is anyone watching?" and only then pushes video to us. Requires ffmpeg and curl.
# Usage: ./push.sh 'rtsp://login:password@192.168.1.20:554/stream1' 'https://alparta.ru/sto/cams/ingest/<key>/'
RTSP="$1"; BASE="$2"; PID=""
if [ -z "$RTSP" ] || [ -z "$BASE" ]; then echo "push.sh RTSP_URL INGEST_URL"; exit 1; fi
trap '[ -n "$PID" ] && kill $PID 2>/dev/null; exit 0' INT TERM
while :; do
  W=$(curl -fsS -m 5 "${BASE}want" 2>/dev/null)
  case "$W" in *'"want":true'*) WANT=1;; *) WANT=0;; esac
  if [ "$WANT" = 1 ] && { [ -z "$PID" ] || ! kill -0 $PID 2>/dev/null; }; then
    ffmpeg -hide_banner -loglevel error -rtsp_transport tcp -i "$RTSP" -an -c:v libx264 -preset veryfast -tune zerolatency \
      -vf "scale='min(854,iw)':-2" -r 10 -g 20 -pix_fmt yuv420p -b:v 600k -maxrate 700k -bufsize 1200k \
      -f hls -hls_time 2 -hls_list_size 6 -hls_flags delete_segments+omit_endlist+independent_segments \
      -method PUT -hls_segment_filename "${BASE}s%d.ts" "${BASE}index.m3u8" &
    PID=$!
  fi
  if [ "$WANT" = 0 ] && [ -n "$PID" ]; then kill $PID 2>/dev/null; PID=""; fi
  sleep 3
done
