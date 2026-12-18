'use strict';
// Voice recognition: ffmpeg -> wav 16k -> whisper.cpp. Local, no external APIs.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BIN = process.env.WHISPER_BIN || 'whisper-cli';
const MODELS = [
  ...(process.env.WHISPER_MODELS ? process.env.WHISPER_MODELS.split(',') : []),
];
// vocabulary prompt: car makes, auto terms - noticeably reduces errors on "Ford Focus", "MANN" etc.
const PROMPT = 'Запись на СТО. Ford Focus, Hyundai Solaris, Kia Rio, Toyota Camry, замена масла, ТО, диагностика, колодки, фильтр MANN W 712/75, Bosch, пост 1, пост 2, подъёмник, приход, расход, аренда.';

function run(cmd, args, opts = {}) {
  return new Promise((res, rej) => execFile(cmd, args, { timeout: 300000, maxBuffer: 8 * 1024 * 1024, ...opts }, (e, so, se) => e ? rej(Object.assign(e, { stderr: se })) : res({ stdout: so, stderr: se })));
}

// audioPath -> text
async function transcribe(audioPath) {
  const base = path.join(os.tmpdir(), 'stobot_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
  const wav = base + '.wav';
  try {
    try { await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', audioPath, '-ar', '16000', '-ac', '1', wav], { timeout: 120000 }); }
    catch { await run('ffmpeg', ['-y', '-loglevel', 'error', '-err_detect', 'ignore_err', '-fflags', '+genpts+igndts+discardcorrupt', '-i', audioPath, '-ar', '16000', '-ac', '1', wav], { timeout: 120000 }); }
    let lastErr = null;
    for (const m of MODELS) {
      if (!fs.existsSync(m)) continue;
      try {
        const { stdout } = await run('nice', ['-n', '5', BIN, '-m', m, '-l', 'ru', '-nt', '-t', '6', '-bs', '1', '-bo', '1', '--prompt', PROMPT, '-f', wav]);
        const text = String(stdout || '').replace(/\[[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();
        if (text) return text;
      } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    return '';
  } finally { try { fs.unlinkSync(wav); } catch {} }
}

module.exports = { transcribe };
