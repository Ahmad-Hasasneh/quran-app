// Install button, update flow, about screen and screen-off hint, in a real browser (builds web/site itself, twice or more).
// Run: PW=/path/to/node_modules/playwright node web/test-pwa.cjs
//   SHOTS=/some/dir     also save screenshots there
//   OLD=/old/web/site   also check the upgrade from that earlier build
const { chromium } = require(process.env.PW || 'playwright');
const assert = require('assert'), http = require('http'), fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const SITE = path.join(__dirname, 'site'), TV = path.join(__dirname, '../app'), URL0 = 'http://localhost:8473/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const release = async () => { await sleep(1100); execFileSync(path.join(__dirname, 'build.sh'), { stdio: 'ignore' }); }; // the build number is a second

let root = SITE, down = false;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
// The recitations come from 127.0.0.1: another origin than localhost, as mp3quran.net is for the real site.
// (Not Playwright's route(): requests it answers keep the old service worker busy, so the new one cannot take over.)
const server = http.createServer((q, s) => {
  if (down) return q.socket.destroy();
  if (q.url.endsWith('.mp3')) {
    const a = +(/bytes=(\d+)/.exec(q.headers.range) || [0, 0])[1];
    s.writeHead(206, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length - a, 'Content-Range': `bytes ${a}-${wav.length - 1}/${wav.length}` });
    return s.end(wav.subarray(a));
  }
  const p = decodeURIComponent(q.url.split('?')[0]), f = p.startsWith('/tv/') ? path.join(TV, p.slice(4) || 'index.html') : path.join(root, p === '/' ? 'index.html' : p);
  fs.readFile(f, (e, b) => {
    if (!e && f.endsWith('/data.js')) b = b.toString().replace(/https:\/\/\w+\.mp3quran\.net\//g, 'http://127.0.0.1:8473/');
    s.writeHead(e ? 404 : 200, { 'Content-Type': TYPES[path.extname(f)] || 'text/plain' }); s.end(e ? '' : b);
  });
});
const wav = Buffer.alloc(44 + 8000 * 120, 128); // two minutes of silence instead of a recitation
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);

(async () => {
  await new Promise((ok, no) => server.listen(8473, ok).on('error', no));
  await release();
  const browser = await chromium.launch();
  const errors = [];
  const context = async o => {
    const c = await browser.newContext(o);
    c.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    return c;
  };
  const phone = (w, h, more) => context(Object.assign({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, more));
  const shot = async (p, n) => { if (process.env.SHOTS) { await p.evaluate(() => document.fonts.ready); await sleep(150); await p.screenshot({ path: path.join(process.env.SHOTS, n + '.png') }); } };
  const step = n => console.log('ok  ' + n);
  const ready = p => p.evaluate(() => navigator.serviceWorker.ready.then(() => new Promise(r => { const t = () => navigator.serviceWorker.controller ? r() : setTimeout(t, 50); t(); })));
  const build = p => p.evaluate(() => window.QURAN_BUILD);
  const workerBuild = p => p.evaluate(() => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = e => r(e.data); navigator.serviceWorker.controller.postMessage('build', [c.port2]); setTimeout(r, 2000, 'no answer'); }));
  // The new worker is in charge. Chrome sometimes lets the old one finish its 30 idle seconds first; with a debugger attached (as here)
  // idle workers are never stopped, so stop them ourselves.
  const taken = async p => {
    if (await workerBuild(p) !== await build(p)) {
      const s = await p.context().newCDPSession(p);
      await s.send('ServiceWorker.enable'); await s.send('ServiceWorker.stopAllWorkers'); await s.detach();
      await sleep(1000);
    }
    assert.strictEqual(await workerBuild(p), await build(p));
  };
  const seen = p => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // "the page is visible again"
  const playing = p => p.waitForFunction(() => { const a = document.getElementById('audio'); return !a.paused && a.currentTime > 0.3; });
  const openPlayer = async p => { await p.click('.row >> nth=0'); await p.click('.sura >> nth=17'); await playing(p); };
  const INSTALL = '[data-act=install]', UPDATE = '[data-act=update]', ABOUT = '[data-act=about]';
  // Nothing in the header may overlap or stick out
  const headerFits = (p, name) => p.evaluate(() => {
    const r = [].map.call(document.querySelectorAll('.hback, h1, .hbtn, .np'), e => e.getBoundingClientRect()).filter(b => b.width && b.height);
    return r.every(b => b.left >= 0 && b.right <= innerWidth) && r.every((a, i) => r.every((b, j) => i >= j || a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1));
  }).then(ok => assert(ok, 'header overlap: ' + name));
  const bipEvent = (p, outcome) => p.evaluate(o => {
    const e = new Event('beforeinstallprompt', { cancelable: true });
    e.prompt = () => { window.prompted = (window.prompted || 0) + 1; };
    e.userChoice = Promise.resolve({ outcome: o });
    dispatchEvent(e);
    return e.defaultPrevented;
  }, outcome);

  // ----- Install -----
  for (const [w, h] of [[360, 640], [390, 844]]) {
    const c = await phone(w, h), p = await c.newPage(), z = w + 'x' + h;
    await p.goto(URL0);
    await p.waitForSelector(INSTALL);
    await headerFits(p, 'home ' + z);
    await shot(p, `home-install-${z}`);
    await p.click(INSTALL); // no prompt from the browser: the steps
    await p.waitForSelector('.sheet li');
    assert(await p.evaluate(() => { const b = document.querySelector('.sbody'); return b.scrollHeight <= b.clientHeight && b.getBoundingClientRect().top >= 0; }), 'the sheet fits ' + z);
    await shot(p, `install-steps-${z}`);
    await p.goBack();
    await p.waitForSelector('.sheet', { state: 'detached' });
    await p.click(INSTALL);
    await p.click('[data-act=close]');
    await p.waitForSelector('.sheet', { state: 'detached' });
    await p.click(INSTALL);
    await p.mouse.click(w / 2, 20); // outside the sheet
    await p.waitForSelector('.sheet', { state: 'detached' });

    assert.strictEqual(await bipEvent(p, 'dismissed'), true);
    await p.click(INSTALL);
    assert.strictEqual(await p.evaluate(() => window.prompted), 1);
    assert.strictEqual(await p.locator('.sheet').count(), 0);
    await p.waitForSelector(INSTALL); // said no: the button stays
    await bipEvent(p, 'accepted');
    await p.click(INSTALL);
    await p.waitForSelector(INSTALL, { state: 'detached' });
    await bipEvent(p, 'dismissed'); // removed from the phone later: the browser offers it again
    await p.waitForSelector(INSTALL);
    await p.evaluate(() => dispatchEvent(new Event('appinstalled')));
    await p.waitForSelector(INSTALL, { state: 'detached' });
    await p.reload();
    await p.waitForSelector(ABOUT);
    assert.strictEqual(await p.locator(INSTALL).count(), 0);
    await c.close();
  }
  for (const [ua, words] of [['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'زر المشاركة'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Edge'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/520]', 'فتح في المتصفح']]) {
    const c = await phone(360, 640, { userAgent: ua }), p = await c.newPage();
    await p.goto(URL0);
    await p.click(INSTALL);
    assert((await p.textContent('.sheet ol')).includes(words));
    assert(await p.evaluate(() => { const b = document.querySelector('.sbody'); return b.scrollHeight <= b.clientHeight; }), 'the sheet fits: ' + words);
    await shot(p, 'install-steps-' + (/iPhone/.test(ua) ? 'iphone' : /Firefox/.test(ua) ? 'firefox-desktop' : 'inapp') + '-360x640');
    await p.evaluate(() => dispatchEvent(new Event('appinstalled'))); // installed from the browser's menu: the steps go away
    await p.waitForSelector('.sheet', { state: 'detached' });
    assert.strictEqual(await p.locator(INSTALL).count(), 0);
    await c.close();
  }
  {
    const c = await phone(390, 844), p = await c.newPage();
    await p.addInitScript(() => { const m = matchMedia.bind(window); window.matchMedia = q => /standalone/.test(q) ? { matches: true } : m(q); });
    await p.goto(URL0);
    await p.waitForSelector(ABOUT);
    assert.strictEqual(await p.locator(INSTALL).count(), 0);
    await c.close();
  }
  { // Android: installed once, then removed. The phone says it is not there, so the button comes back; installed again, it goes
    const c = await phone(390, 844, { userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36' }), p = await c.newPage();
    await p.addInitScript(() => {
      localStorage.setItem('quran-prefs', JSON.stringify({ order: 'asc', installed: true }));
      window.onPhone = []; navigator.getInstalledRelatedApps = () => Promise.resolve(window.onPhone);
    });
    await p.goto(URL0);
    await p.waitForSelector(INSTALL);
    await p.evaluate(() => { window.onPhone = [{ platform: 'webapp' }]; document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForSelector(INSTALL, { state: 'detached' });
    await c.close();
  }
  step('install: prompt, manual steps, hidden when installed, back after the app is removed');

  // ----- Update -----
  {
    const c = await phone(360, 640), p = await c.newPage();
    await p.goto(URL0);
    await ready(p);
    assert.strictEqual(await p.locator(UPDATE).count(), 0); // first visit
    const b1 = await build(p);
    await p.evaluate(() => caches.open('quran-audio').then(a => a.put(new URL('audio/123/001.mp3', location.href).href, new Response('mine'))));
    const saved = () => p.evaluate(() => caches.open('quran-audio').then(a => a.match(new URL('audio/123/001.mp3', location.href).href)).then(r => r && r.text()));
    await openPlayer(p);
    await p.evaluate(() => { window.mark = 1; });

    await release();
    await seen(p);
    await p.waitForSelector(UPDATE);
    await headerFits(p, 'player with update');
    await shot(p, 'player-update-360x640');
    const t1 = await p.evaluate(() => document.getElementById('audio').currentTime);
    await sleep(3000);
    assert.strictEqual(await p.evaluate(() => window.mark), 1); // no reload by itself
    assert(await p.evaluate(t => { const a = document.getElementById('audio'); return !a.paused && a.currentTime > t + 2; }, t1), 'still playing');
    assert.strictEqual(await workerBuild(p), b1); // the new worker waits
    await p.goBack(); await headerFits(p, 'surahs with update'); await shot(p, 'surahs-update-360x640');
    await p.goBack(); await headerFits(p, 'home with update'); await shot(p, 'home-update-360x640');
    await p.setViewportSize({ width: 390, height: 844 }); await headerFits(p, 'home with update 390'); await shot(p, 'home-update-390x844');
    await p.setViewportSize({ width: 360, height: 640 });

    // Another window updates: this one, still playing, keeps playing and keeps its button
    const p2 = await c.newPage();
    await p2.goto(URL0);
    await p2.waitForFunction(b => window.QURAN_BUILD > b, b1);
    await sleep(1500); // the fresh page is the new version already: its worker takes over with no button and no reload
    assert.strictEqual(await p2.locator(UPDATE).count(), 0);
    await taken(p2);
    await p2.close();
    assert.strictEqual(await p.evaluate(() => window.mark), 1);
    assert(await p.evaluate(() => !document.getElementById('audio').paused));
    let loads = 0;
    p.on('load', () => loads++);
    await p.click(UPDATE);
    await p.waitForFunction(b => window.QURAN_BUILD > b, b1);
    await sleep(1500);
    assert.strictEqual(loads, 1);
    assert.strictEqual(await p.locator(UPDATE).count(), 0);
    step('update: seen from another window');

    // The usual way: one window, a waiting worker, a tap
    const b2 = await build(p);
    await openPlayer(p);
    await release();
    await seen(p);
    await p.waitForSelector(UPDATE);
    const at = await p.evaluate(() => Math.floor(document.getElementById('audio').currentTime));
    loads = 0;
    await p.click(UPDATE);
    await p.waitForFunction(b => window.QURAN_BUILD > b, b2);
    await p.waitForSelector('[data-act=resume]');
    await sleep(4500); // longer than the safety timer: still one reload
    assert.strictEqual(loads, 1);
    assert.strictEqual(await p.locator(UPDATE).count(), 0);
    await taken(p);
    assert.strictEqual(await saved(), 'mine');
    assert.deepStrictEqual(await p.evaluate(() => caches.keys().then(k => k.filter(x => /shell/.test(x)))), ['quran-shell-' + await build(p)]);
    assert((await p.evaluate(() => JSON.parse(localStorage['quran-last']).t)) >= at);
    step('update: button, one reload under the new worker, place and downloads kept');

    // Opened from the phone's own copy (server unreachable) while a newer worker waits: taken silently at startup
    const b3 = await build(p);
    await release();
    await seen(p);
    await p.waitForSelector(UPDATE);
    down = true;
    await p.reload();
    await p.waitForFunction(b => window.QURAN_BUILD > b, b3);
    await sleep(800);
    assert.strictEqual(await p.locator(UPDATE).count(), 0);
    await taken(p);
    assert.deepStrictEqual(await p.evaluate(() => Promise.all(['400 20px Amiri', '700 20px Amiri', "600 20px 'Noto Kufi Arabic'"].map(f => document.fonts.load(f, 'ق').then(l => l[0].status)))),
      ['loaded', 'loaded', 'loaded']); // the new version brings its fonts along
    down = false;
    assert.strictEqual(await saved(), 'mine');
    await c.close();
    step('update: waiting at startup, taken silently (offline too)');
  }
  if (process.env.OLD) {
    const c = await phone(390, 844), p = await c.newPage();
    root = process.env.OLD;
    await p.goto(URL0); await ready(p); // the earlier version, installed
    await p.evaluate(() => { window.mark = 1; return caches.open('quran-audio').then(a => a.put('audio/1/001.mp3', new Response('mine'))); });
    await openPlayer(p);
    root = SITE; // released while the old page is open and playing
    await p.evaluate(() => navigator.serviceWorker.getRegistration().then(r => r.update()));
    await sleep(2500);
    assert.strictEqual(await p.evaluate(() => window.mark), 1);
    assert(await p.evaluate(() => !document.getElementById('audio').paused), 'the old page keeps playing');
    let loads = 0;
    p.on('load', () => loads++);
    await p.goto(URL0); // opened again
    await p.waitForSelector(ABOUT);
    await sleep(2500);
    assert.strictEqual(loads, 1);
    assert.strictEqual(await p.locator(UPDATE).count(), 0);
    await taken(p);
    assert.deepStrictEqual((await p.evaluate(() => caches.keys())).sort(), ['quran-audio', 'quran-shell-' + await build(p)]);
    assert.strictEqual(await p.evaluate(() => caches.match('audio/1/001.mp3').then(r => r.text())), 'mine');
    down = true; await p.reload(); await p.waitForSelector(ABOUT); down = false; // and it opens offline
    await c.close();
    step('update: from the earlier version');
  }

  // ----- About and the hint -----
  for (const [w, h] of [[360, 640], [390, 844]]) {
    const c = await phone(w, h), p = await c.newPage(), z = w + 'x' + h;
    await p.goto(URL0);
    await p.click(ABOUT);
    await p.waitForSelector('.acard');
    await headerFits(p, 'about ' + z);
    assert((await p.textContent('.abver')).includes(require('../app/appinfo.json').version));
    assert(await p.locator('.acard').count() >= 6);
    await shot(p, `about-tips-${z}`);
    const bottom = () => p.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = 1e6; return s.scrollHeight <= s.clientHeight || s.scrollTop > 0; });
    assert(await bottom());
    await shot(p, `about-tips-end-${z}`);
    await p.click('[data-k=sources]');
    await p.waitForSelector('.acard a[href="https://www.mp3quran.net"]');
    assert.strictEqual(await p.evaluate(() => [].every.call(document.querySelectorAll('.acard a'), a => a.target === '_blank' && a.rel === 'noopener')), true);
    await shot(p, `about-sources-${z}`);
    assert(await bottom());
    await shot(p, `about-sources-end-${z}`);
    await c.route('https://www.mp3quran.net/**', r => r.fulfill({ body: 'x' }));
    const [pop] = await Promise.all([c.waitForEvent('page'), p.click('.acard a >> nth=0')]);
    await pop.waitForURL('https://www.mp3quran.net/'); await pop.close();
    assert.strictEqual(c.pages().length, 1); // one tap, one page
    await p.goBack();
    await p.waitForSelector('.browse');
    assert.strictEqual(await p.locator('.acard').count(), 0);

    await openPlayer(p);
    await p.waitForSelector('.hint');
    await shot(p, `player-hint-${z}`);
    const box = await p.locator('.hx').boundingBox();
    assert(box.width >= 44 && box.height >= 44);
    assert(await p.evaluate(() => [].every.call(document.querySelectorAll('.ctrls .btn'), b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })), 'the controls stay on screen ' + z);
    await p.click('.hx');
    await p.waitForSelector('.hint', { state: 'detached' });
    assert(await p.evaluate(() => !document.getElementById('audio').paused));
    await p.reload();
    await p.click('[data-act=resume]');
    await p.waitForSelector('#pnext');
    assert.strictEqual(await p.locator('.hint').count(), 0);
    await c.close();
  }
  step('about: tabs, links, back; hint: shown, closed for good');

  // ----- Mac window: its own tips, addresses as text (it would not open links) -----
  {
    const c = await context({ viewport: { width: 1920, height: 1080 } }), p = await c.newPage();
    await p.addInitScript(() => { window.webkit = { messageHandlers: { quran: { postMessage: () => Promise.resolve({}) } } }; });
    await p.goto(URL0 + 'tv/');
    await p.click(ABOUT);
    assert((await p.textContent('.list')).includes('لوحة المفاتيح'));
    await shot(p, 'mac-about-tips');
    await p.click('[data-k=sources]');
    assert.strictEqual(await p.locator('.acard a, ' + INSTALL).count(), 0);
    await shot(p, 'mac-about-sources');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.browse');
    await c.close();
    step('mac: about');
  }

  // ----- TV: arrows and OK only -----
  {
    const c = await context({ viewport: { width: 1920, height: 1080 } }), p = await c.newPage();
    const focus = () => p.evaluate(() => { const f = document.querySelectorAll('.f.focus'); return f.length === 1 ? f[0].getAttribute('data-act') || f[0].className.split(' ')[1] : 'focus x' + f.length; });
    const keys = async (...ks) => { for (const k of ks) { await p.keyboard.press(k); await sleep(30); } return focus(); };
    await p.goto(URL0 + 'tv/');
    await p.waitForSelector('.row');
    assert.strictEqual(await p.locator(INSTALL + ', .hint').count(), 0);
    assert.strictEqual(await focus(), 'reciter');
    assert.strictEqual(await keys('ArrowDown', 'ArrowUp', 'ArrowUp'), 'search');
    assert.strictEqual(await keys('ArrowUp'), 'about');
    await headerFits(p, 'tv home');
    await shot(p, 'tv-home-header-focus');
    assert.strictEqual(await keys('ArrowDown'), 'search');
    assert.strictEqual(await keys('ArrowUp', 'Enter'), 'tab');
    await shot(p, 'tv-about-tips');
    const n = await p.locator('.acard').count(), visible = () => p.evaluate(() => { const r = document.querySelector('.f.focus').getBoundingClientRect(), b = document.getElementById('scroll').getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom + 1; });
    for (let i = 0; i < Math.ceil(n / 2); i++) { assert.strictEqual(await keys('ArrowDown'), 'acard'); assert(await visible(), 'card row ' + i + ' visible'); }
    await shot(p, 'tv-about-tips-end');
    for (let i = 0; i < Math.ceil(n / 2); i++) await keys('ArrowUp');
    assert.strictEqual(await focus(), 'tab');
    assert.strictEqual(await keys('ArrowLeft', 'Enter'), 'tab');
    assert.strictEqual(await p.locator('.acard a').count(), 0); // addresses as text on the TV
    assert((await p.textContent('.list')).includes('mp3quran.net'));
    await shot(p, 'tv-about-sources');
    assert.strictEqual(await keys('ArrowDown', 'Enter', 'ArrowUp'), 'tab');
    assert.strictEqual(await p.getAttribute('.f.focus', 'data-k'), 'sources');
    await keys('Escape');
    await p.waitForSelector('.browse');
    assert.strictEqual(await focus(), 'about'); // back where we were
    // With a resume banner and a now-playing line: home list, search, resume, header
    await keys('ArrowDown', 'ArrowDown', 'Enter');
    await p.waitForSelector('.sura');
    assert.strictEqual(await keys('Enter'), 'toggle');
    await playing(p);
    assert.strictEqual(await keys('ArrowUp'), 'toggle'); // nothing in the header here
    await keys('Escape'); await p.waitForSelector('.sura'); await sleep(450);
    await keys('Escape'); await p.waitForSelector('.browse');
    assert.strictEqual(await keys('ArrowUp', 'ArrowUp', 'ArrowUp'), 'about');
    await headerFits(p, 'tv home playing');
    await shot(p, 'tv-home-header-focus-playing');
    assert.strictEqual(await keys('ArrowDown'), 'resume');
    await c.close();
    step('tv: header, about and tabs with the remote');
  }

  assert.deepStrictEqual(errors, []);
  await browser.close();
  server.close();
  console.log('all ok');
})().catch(e => { console.error(e); process.exit(1); });
