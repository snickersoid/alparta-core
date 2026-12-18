'use strict';
// node test/shots.js <client link url> - screenshots of the client page (phone/desktop) into ../shots
const { chromium } = require('playwright');
const path = require('path'), fs = require('fs'); const out = path.join(__dirname, '..', 'shots'); fs.mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch(); const errs = [];
  for (const [name, vp, mob] of [['client-mobile', { width: 390, height: 780 }, true], ['client-desktop', { width: 1100, height: 760 }, false]]) {
    const c = await b.newContext({ viewport: vp, isMobile: mob, deviceScaleFactor: mob ? 2 : 1 }); const p = await c.newPage();
    p.on('pageerror', e => errs.push(String(e))); await p.goto(process.argv[2]); await p.waitForTimeout(9000);
    const st = await p.evaluate(() => { const v = document.getElementById('v'); return { t: v.currentTime, w: v.videoWidth, msg: getComputedStyle(document.getElementById('msg')).display }; });
    console.log(name, JSON.stringify(st)); await p.screenshot({ path: path.join(out, name + '.png') }); await c.close();
  }
  console.log('errors', JSON.stringify(errs)); await b.close();
})();
