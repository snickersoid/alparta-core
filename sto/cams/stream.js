'use strict';
// Stream manager: RTSP/HLS -> HLS (ffmpeg) ONLY while someone is watching. Video is not recorded (segments live ~12 s and are deleted).
// Limits: global (MAX_TOTAL), per cabinet (MAX_TENANT), idle without viewers (IDLE_MS), session ceiling (MAX_RUN_MS).
const { spawn } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const L = {
  MAX_TOTAL: +process.env.STO_CAMS_MAX_TOTAL || 3,
  MAX_TENANT: +process.env.STO_CAMS_MAX_TENANT || 2,
  IDLE_MS: +process.env.STO_CAMS_IDLE_MS || 40000,
  MAX_RUN_MS: +process.env.STO_CAMS_MAX_RUN_MS || 2 * 3600 * 1000,
};
const ROOT = process.env.STO_CAMS_TMP || path.join(os.tmpdir(), 'sto-cams');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const running = new Map();   // camId -> {proc, tenantId, started, touched, dir, err}
const dirOf = id => path.join(ROOT, String(id));
const wanted = new Map();    // push cameras: camId -> until (ms), the agent asks /want

function clean(dir) { try { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); } catch { } }

function args(cam, src) {
  const hls = ['-t', String(Math.round(L.MAX_RUN_MS / 1000) + 60), '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments+omit_endlist+independent_segments', '-hls_segment_filename', path.join(dirOf(cam.id), 's%d.ts'), path.join(dirOf(cam.id), 'index.m3u8')];
  const enc = ['-an', '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-vf', "scale='min(854,iw)':-2", '-r', '10', '-g', '20', '-pix_fmt', 'yuv420p', '-b:v', '600k', '-maxrate', '700k', '-bufsize', '1200k'];
  const base = ['-hide_banner', '-loglevel', 'error'];
  if (cam.kind === 'test') {
    const font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
    const vf = fs.existsSync(font) ? `testsrc2=size=854x480:rate=10,drawtext=fontfile=${font}:text='ALPARTA СТО - ${String(cam.name).replace(/[^\w\s-]/g, '').slice(0, 30) || 'test'}  %{localtime\\:%H\\:%M\\:%S}':x=20:y=20:fontsize=30:fontcolor=white:box=1:boxcolor=black@0.55` : 'testsrc2=size=854x480:rate=10';
    return [...base, '-re', '-f', 'lavfi', '-i', vf, ...enc.filter((x, i, a) => a[i - 1] !== '-vf' && x !== '-vf' && x !== '-an' ? true : false), ...hls];
  }
  const input = /^rtsps?:/i.test(src) ? ['-rtsp_transport', 'tcp', '-timeout', '8000000', '-i', src] : ['-rw_timeout', '8000000', '-i', src];
  const v = cam.transcode ? enc : ['-an', '-c:v', 'copy'];
  return [...base, ...input, ...v, ...hls];
}

function canStart(tenantId) {
  if (running.size >= L.MAX_TOTAL) return 'Слишком много одновременных трансляций, попробуйте через минуту';
  let n = 0; for (const r of running.values()) if (r.tenantId === tenantId) n++;
  if (n >= L.MAX_TENANT) return 'Лимит одновременных трансляций кабинета';
  return null;
}

// ensure: return {ok, error?}; starts ffmpeg on the first viewer. src - decrypted address.
function ensure(cam, src) {
  if (cam.kind === 'push') { wanted.set(cam.id, Date.now() + L.IDLE_MS); return { ok: true }; }
  const cur = running.get(cam.id); if (cur) { cur.touched = Date.now(); return { ok: true }; }
  const lim = canStart(cam.tenant_id); if (lim) return { ok: false, error: lim, busy: true };
  const dir = dirOf(cam.id); fs.mkdirSync(dir, { recursive: true }); clean(dir);
  const proc = spawn(FFMPEG, args(cam, src), { stdio: ['ignore', 'ignore', 'pipe'] });
  const r = { proc, tenantId: cam.tenant_id, started: Date.now(), touched: Date.now(), dir, err: '' };
  proc.stderr.on('data', d => { r.err = (r.err + d).slice(-600); });
  proc.on('exit', code => { running.delete(cam.id); r.exited = code; if (code && ensure.onFail) ensure.onFail(cam.id, r.err); setTimeout(() => { if (!running.has(cam.id)) clean(dir); }, 15000); });
  proc.on('error', e => { r.err = String(e.message); running.delete(cam.id); });
  running.set(cam.id, r);
  return { ok: true };
}
function touch(camId) { const r = running.get(camId); if (r) r.touched = Date.now(); if (wanted.has(camId)) wanted.set(camId, Date.now() + L.IDLE_MS); }
const isWanted = camId => (wanted.get(camId) || 0) > Date.now();
function stop(camId) { const r = running.get(camId); if (r) { try { r.proc.kill('SIGKILL'); } catch { } running.delete(camId); } wanted.delete(camId); }
function stopAll() { for (const id of [...running.keys()]) stop(id); }
function status() { return [...running.entries()].map(([id, r]) => ({ camId: id, tenantId: r.tenantId, sec: Math.round((Date.now() - r.started) / 1000), idleSec: Math.round((Date.now() - r.touched) / 1000) })); }

const reaper = setInterval(() => {
  const now = Date.now();
  for (const [id, r] of running) if (now - r.touched > L.IDLE_MS || now - r.started > L.MAX_RUN_MS) stop(id);
  for (const [id, u] of wanted) if (u < now) wanted.delete(id);
  // push directories: keep no more than 14 files
  try { for (const d of fs.existsSync(ROOT) ? fs.readdirSync(ROOT) : []) { const p = path.join(ROOT, d); if (running.has(+d)) continue; const fl = fs.readdirSync(p).map(f => ({ f, t: fs.statSync(path.join(p, f)).mtimeMs })).sort((a, b) => b.t - a.t); fl.slice(14).forEach(x => fs.unlinkSync(path.join(p, x.f))); if (fl.length && now - fl[0].t > 120000) fl.forEach(x => { try { fs.unlinkSync(path.join(p, x.f)); } catch { } }); } } catch { }
}, 10000);
reaper.unref();
process.on('exit', stopAll);
for (const sig of ['SIGINT', 'SIGTERM']) { const h = () => { stopAll(); process.removeListener(sig, h); if (!process.listenerCount(sig)) process.kill(process.pid, sig); }; process.on(sig, h); }

// A single JPEG frame. src - decrypted address. For push - from local segments.
function snapshot(cam, src, outFile) {
  return new Promise(resolve => {
    let input;
    if (cam.kind === 'test') input = ['-f', 'lavfi', '-i', 'testsrc2=size=854x480:rate=1'];
    else if (cam.kind === 'push') { const m = path.join(dirOf(cam.id), 'index.m3u8'); if (!fs.existsSync(m) || Date.now() - fs.statSync(m).mtimeMs > 30000) return resolve({ ok: false, error: 'агент камеры не передаёт видео' }); input = ['-i', m]; }
    else if (running.has(cam.id) && fs.existsSync(path.join(dirOf(cam.id), 'index.m3u8'))) input = ['-i', path.join(dirOf(cam.id), 'index.m3u8')];
    else input = /^rtsps?:/i.test(src) ? ['-rtsp_transport', 'tcp', '-timeout', '8000000', '-i', src] : ['-rw_timeout', '8000000', '-i', src];
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...input, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', outFile], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = ''; p.stderr.on('data', d => { err = (err + d).slice(-300); });
    const to = setTimeout(() => p.kill('SIGKILL'), 20000);
    p.on('exit', code => { clearTimeout(to); const ok = code === 0 && fs.existsSync(outFile) && fs.statSync(outFile).size > 500; resolve(ok ? { ok: true, size: fs.statSync(outFile).size } : { ok: false, error: err || 'нет кадра' }); });
    p.on('error', e => { clearTimeout(to); resolve({ ok: false, error: e.message }); });
  });
}
module.exports = { ensure, touch, stop, stopAll, status, snapshot, isWanted, dirOf, ROOT, limits: L, wanted };
