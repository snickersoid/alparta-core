# STO CAMS: shop cameras (option)

## What is done
Module `sto/cams` (a "Cameras" tab in the cabinet, an option per cabinet).
- Sources: IP camera over RTSP, ONVIF (RTSP address discovery, WS-Security digest), cloud/any HLS address, an agent in the shop (push), an ffmpeg test stream (demo).
- A camera is bound to a post (`sto_crm_posts`), up to 12 cameras per cabinet. Camera addresses are encrypted in the DB (AES-256-GCM) and masked in the API.
- Client link `/sto/cams/watch/<token>`: 192-bit token (only sha256 in the DB), lifetime 1-72 h, only the cameras of its post, manual revocation, auto-revocation on status issued/ready/cancelled (by work order number), no more than 4 distinct IPs per minute per link, noindex, no referrer.
- RTSP->HLS via ffmpeg only while someone is watching: start on the first playlist request, stop after 40 s without viewers, session ceiling 2 h, limits of 3 streams total and 2 per cabinet (env `STO_CAMS_MAX_TOTAL/_MAX_TENANT/_IDLE_MS/_MAX_RUN_MS`). Video is not recorded: 2 s segments, a window of 6, deleted. Child ffmpeg processes are killed when the process stops.
- Snapshots: on work-order status change (a hook in the loader on `POST /sto/api/wo/orders/:id/status`, a snapshot from each camera of the post) and manually; stored as jpg in `cams/data/snaps` for 60 days (`STO_CAMS_SNAP_DAYS`), then deleted. API `listSnaps(t, workorderId)`, `GET /sto/api/cams/snapshots?workorderId=`.
- No open camera ports: the push variant. `edge/push.sh` on a mini-PC in the shop asks `GET /sto/cams/ingest/<key>/want` every 3 s and only while someone watches pushes HLS over HTTPS PUT to us. The camera key is shown once.
- SSRF protection: only rtsp/rtsps/http/https addresses, localhost/loopback/link-local are forbidden.
- Admin: `/admin/sto/cams` (streams and counters).

## API for other modules (`ctx.api.cams`)
`createLink(t,{postId|cameraIds,workorderId,clientName,hours})` -> `{url,expiresAt}`; `onStatusChange(t,{workorderId,status,postId})`; `takeSnapshot(t,camId,{workorderId,reason})`; `listSnaps(t,workorderId)`; `revokeByWorkorder(t,wo)`; `seedDemo(t)`.
HTTP: `/sto/api/cams/{cameras,links,snapshots,onvif/probe}` (cabinet login required; adding cameras - owner/admin).

## Tested
`test/unit.js` (ONVIF parsing), `test/e2e.sh` on a stub server (22 checks: link, page, m3u8, segment, camera and cabinet isolation, traversal, SSRF, master role, push PUT/want, revocation, idle stop, no stray ffmpeg), plus a browser check that the video plays.
NOT tested: a live IP camera and ONVIF (no hardware), cloud camera providers, a push agent with a real camera (only PUT reception was tested).

## Operation and rollback
Load: one transcoded stream is about 0.3-0.6 core; for H.264 cameras transcoding can be disabled (`transcode=0`, ffmpeg copy). Traffic is about 0.6 Mbit/s per viewer. Disable the module: `sto/disabled.json {"cams":true}`. Rollback: remove 'cams' from ORDER in loader.js, the hook in the loader and the lines in core/index.js, then restart the process.
