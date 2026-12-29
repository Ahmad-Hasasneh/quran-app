// UI checks in real browsers: nothing passes the screen edge, and no button press is lost.
// Run: web/build.sh && PW=/path/to/node_modules/playwright node web/test-ui.cjs
//   MP3=/path/file.mp3   any mp3 of a few minutes (default: made with ffmpeg in the temp folder). mp3quran.net is never called.
//   ONLY=overflow,sizes,clicks,keys,tv   run some of the checks      ENGINE=chromium | webkit   one engine only      SETUP=laptop | mac | phone   one place for the clicks
//   ROOT=/other/checkout                 test another copy (to prove the checks fail on the old code)
const { chromium, webkit } = require(process.env.PW || 'playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = process.env.ROOT || path.join(__dirname, '..');
const BASE = 'http://localhost:8472'; // no server runs: the browser's requests are answered from the files on disk
const want = (k) => !process.env.ONLY || process.env.ONLY.split(',').includes(k);

let MP3 = process.env.MP3;
if (!MP3) {
  MP3 = path.join(os.tmpdir(), 'quran-test-tone.mp3');
  if (!fs.existsSync(MP3)) require('child_process').execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=600', '-ac', '1', '-b:a', '32k', MP3]);
}
const mp3 = fs.readFileSync(MP3);

let passed = 0;
const failures = [];
const check = (ok, what) => { if (ok) passed++; else { failures.push(what); console.log('  FAIL ' + what); } };

// ----- /site = the phone and laptop build, /app = the page as the TV and the Mac app load it -----
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/json' };
const answer = (route) => {
  const u = new URL(route.request().url()).pathname;
  const f = path.join(ROOT, u.startsWith('/site/') ? 'web' + u : u);
  return fs.existsSync(f) ? route.fulfill({ contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }) : route.fulfill({ status: 404, body: '' });
};

const SETUPS = {
  laptop: { dir: 'site', viewport: { width: 1440, height: 900 } },
  mac: { dir: 'app', viewport: { width: 1920, height: 1080 }, bridge: true },
  phone: { dir: 'site', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  tv: { dir: 'app', viewport: { width: 1920, height: 1080 } }
};

async function open(browser, name, viewport) {
  const s = SETUPS[name];
  const ctx = await browser.newContext({ viewport: viewport || s.viewport, hasTouch: !!s.hasTouch, isMobile: !!s.isMobile, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.net = { broken: false };
  page.setup = name;
  page.on('pageerror', (e) => { // WebKit reports a download cut off by a reload or a cancel as an error; the app handles it
    if (!/\.mp3 due to access control checks/.test(e.message)) check(false, name + ': page error: ' + e.message);
  });
  await page.route(BASE + '/**', answer);
  await page.route(/^https?:\/\/(?!localhost)/, (r) => {
    const q = r.request(), g = /bytes=(\d+)-(\d*)/.exec(q.headers().range || '');
    if (!/\.mp3/.test(q.url())) return r.abort();
    if (page.net.broken) return r.fulfill({ status: 404, body: '', headers: { 'Access-Control-Allow-Origin': '*' } });
    if (q.resourceType() === 'fetch') return; // a download: stays "in progress"
    const a = g ? +g[1] : 0, z = g && g[2] ? +g[2] : mp3.length - 1;
    const h = { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes' };
    if (g) h['content-range'] = `bytes ${a}-${z}/${mp3.length}`;
    return r.fulfill({ status: g ? 206 : 200, headers: h, body: mp3.subarray(a, z + 1) });
  });
  if (s.bridge) await page.addInitScript(() => { // the Mac app's native side, as far as the page can tell
    window.webkit = { messageHandlers: { quran: { postMessage: (m) => Promise.resolve(m.cmd === 'list' ? {} : true) } } };
  });
  await page.goto(`${BASE}/${s.dir}/index.html`);
  await page.waitForSelector('.f.focus');
  await page.evaluate(() => document.fonts && document.fonts.ready);
  return page;
}

const screenOf = (page) => page.evaluate(() => document.getElementById('app').className.replace('scr-', ''));
const until = async (page, fn, arg, ms) => { try { await page.waitForFunction(fn, arg, { timeout: ms || 4000, polling: 50 }); return true; } catch (e) { return false; } };
// A direct DOM click: only to get to a screen, never what is being tested
const poke = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);

// A reciter with more than one recitation, so the recitation chips are there too
const RECITER = () => RECITERS.findIndex((r) => r.p && r.m.length > 1 && r.m.every((m) => !m.x && m.l === '1-114'));

async function goTo(page, screen) {
  for (let n = 0; n < 6 && (await screenOf(page)) !== 'home'; n++) {
    if (screen === (await screenOf(page))) break;
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    const was = await screenOf(page);
    await page.evaluate(() => history.back());
    await until(page, (w) => document.getElementById('app').className !== 'scr-' + w, was, 1500);
  }
  let at = await screenOf(page);
  if (at === 'home' && screen !== 'home') {
    if (!(await page.evaluate(() => document.querySelector('.fopt[data-k="*"]').classList.contains('on')))) await poke(page, '.fopt[data-k="*"]');
    await poke(page, `.row[data-i="${await page.evaluate(RECITER)}"]`);
    at = 'surahs';
  }
  if (at === 'surahs' && screen === 'player') await poke(page, '.sura[data-n="5"]');
  if ((await screenOf(page)) !== screen) throw new Error('could not reach ' + screen);
}
const play = async (page) => {
  await page.evaluate(() => { const a = document.querySelector('audio'); if (a.src && a.paused) a.play().catch(() => {}); });
  if (!(await until(page, () => { const a = document.querySelector('audio'); return !a.paused && a.readyState > 2 && a.duration > 0; }, null, 8000))) throw new Error('audio did not play');
};
const seekTo = (page, f) => page.evaluate((x) => { const a = document.querySelector('audio'); a.currentTime = a.duration * x; }, f);

// ----- 1. Nothing passes the edge of the screen, and nothing scrolls sideways -----
function measure() {
  const bad = [], vw = document.documentElement.clientWidth;
  [document.documentElement, document.body, document.getElementById('app'), document.querySelector('header'), document.querySelector('.pl')].forEach((el) => {
    if (el && el.scrollWidth > el.clientWidth) bad.push(`${el.id || el.className || el.tagName} scrolls sideways (${el.scrollWidth} > ${el.clientWidth})`);
  });
  document.querySelectorAll('header, header *, .pl, .pl *').forEach((el) => {
    if (el.closest('svg') && el.tagName !== 'svg') return;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height || getComputedStyle(el).display === 'none') return;
    const ring = el.id === 'pknob' ? 4 : 0; // the knob's soft ring is a shadow: not in its box
    if (b.left - ring < -0.5 || b.right + ring > vw + 0.5) bad.push(`${el.id || el.className || el.tagName} spans ${(b.left - ring).toFixed(1)}…${(b.right + ring).toFixed(1)} of ${vw}`);
  });
  return bad;
}
async function overflowChecks(browser, eng) {
  for (const [w, h] of [[320, 568], [360, 640], [390, 844], [412, 915]]) {
    const page = await open(browser, 'phone', { width: w, height: h });
    await goTo(page, 'player');
    await play(page);
    await page.evaluate(() => document.querySelector('audio').pause());
    for (const screen of ['player', 'home']) {
      await goTo(page, screen);
      const bar = screen === 'player' ? '.bar' : '.mini', fill = screen === 'player' ? '#pfill' : '#nfill';
      for (const f of [0, 0.5, 1]) {
        await seekTo(page, f);
        await until(page, ([s, x]) => Math.abs(parseFloat(document.querySelector(s).style.width || 0) - x * 100) < 1, [fill, f]);
        const bad = await page.evaluate(measure);
        check(!bad.length, `${eng} ${w}px ${screen} at ${f * 100}%: ${bad.join('; ')}`);
      }
      const b = await page.locator(bar).boundingBox(), y = b.y + b.height / 2;
      await page.mouse.move(b.x + b.width / 2, y);
      await page.mouse.down();
      for (const x of [b.x + b.width / 2, 0, w - 1]) {
        await page.mouse.move(x, y, { steps: 3 });
        const bad = await page.evaluate(measure);
        check(!bad.length, `${eng} ${w}px ${screen} dragging at x=${Math.round(x)}: ${bad.join('; ')}`);
      }
      await page.mouse.up();
      await seekTo(page, 0.5);
    }
    await goTo(page, 'player');
    page.net.broken = true;
    await poke(page, '.btn[data-act="next"]');
    check(await until(page, () => !!document.querySelector('.btn[data-act="retry"]')), `${eng} ${w}px: no error state`);
    const bad = await page.evaluate(measure);
    check(!bad.length, `${eng} ${w}px player in the error state: ${bad.join('; ')}`);
    await page.context().close();
  }
}

// ----- 2. Phone: everything you tap is at least 44px, and the player fits small screens -----
async function sizeChecks(browser, eng) {
  for (const [w, h] of [[320, 568], [360, 640], [390, 844]]) {
    const page = await open(browser, 'phone', { width: w, height: h });
    await goTo(page, 'player');
    await play(page);
    for (const screen of ['player', 'surahs', 'home']) {
      await goTo(page, screen);
      const small = await page.evaluate(() => [...document.querySelectorAll('.f, .hback, .npbtn')].map((el) => {
        const b = el.getBoundingClientRect();
        return b.width < 43.5 || b.height < 43.5 ? `${(el.getAttribute('data-act') || el.className)} ${Math.round(b.width)}x${Math.round(b.height)}` : '';
      }).filter((x, i, a) => x && a.indexOf(x) === i));
      check(!small.length, `${eng} ${w}x${h} ${screen}: too small to tap: ${small.slice(0, 6).join(', ')}`);
    }
    await goTo(page, 'player');
    const out = await page.evaluate(() => [...document.querySelectorAll('.btn')].filter((el) => {
      const b = el.getBoundingClientRect(); return b.top < 0 || b.bottom > innerHeight;
    }).map((el) => el.getAttribute('data-act')));
    check(!out.length, `${eng} ${w}x${h} player: off screen: ${out.join(', ')}`);
    await page.context().close();
  }
}

// ----- 3. Every button, pressed the way a person does: down, a moment, up — while a recitation plays -----
const SRC = () => document.querySelector('audio').src, PAUSED = () => document.querySelector('audio').paused;
const SCR = () => document.getElementById('app').className, FAV = () => localStorage.getItem('quran-fav');
const TIME = () => Math.round(document.querySelector('audio').currentTime / 20); // ±30 s moves it, a second of playback doesn't
const TARGETS = [
  ['player', '.btn[data-act="favt"]', FAV], ['player', '.btn[data-act="order"]', () => localStorage.getItem('quran-prefs')],
  ['player', '.btn[data-act="toggle"]', PAUSED], ['player', '.btn[data-act="next"]', SRC], ['player', '.btn[data-act="prev"]', SRC],
  ['player', '.btn[data-act="back30"]', TIME], ['player', '.btn[data-act="fwd30"]', TIME], ['player', '.hback', SCR],
  ['surahs', '.abtn[data-act="favr"]', FAV], ['surahs', '.abtn[data-act="dlall"]', () => /إيقاف/.test(document.querySelector('#adl').textContent)],
  ['surahs', '.abtn[data-act="pick"]', () => document.querySelector('.acts').classList.contains('picking')],
  ['surahs', '.mchip:not(.sel)', () => document.querySelector('.mchip.sel').getAttribute('data-i')],
  ['surahs', '.sura[data-n="7"]', () => document.querySelector('#app').className + (document.querySelector('.acts.picking') ? ' choosing' : '')], // a short press plays it, a long one starts choosing
  ['surahs', '.ssearch .sbox', () => document.activeElement.id], ['surahs', '.hback', SCR],
  ['surahs', '.npbtn', PAUSED], ['surahs', '.npt', SCR],
  ['home', '.npbtn', PAUSED], ['home', '.npt', SCR], ['home', '.resume', SCR], ['home', '.search .sbox', () => document.activeElement.id],
  ['home', '.row', SCR], ['home', '.fopt:not(.on)', () => document.querySelector('.rail .on').getAttribute('data-k')],
  ['home', '.fopt[data-k="ft"]:not(.on)', () => document.querySelector('.rail .on').getAttribute('data-k')],
  ['home', '.fl:not(.on)', () => document.querySelector('.rail .on').getAttribute('data-k')]
];

// Points to press: the middle, near both ends, and on every icon or label inside
const pointsIn = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) throw new Error(s + ' is not on the page: ' + document.getElementById('app').innerText.slice(0, 160).replace(/\s+/g, ' '));
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const b = el.getBoundingClientRect(), mid = b.top + b.height / 2, inset = Math.min(14, b.width / 4);
  const pts = [['middle', b.left + b.width / 2, mid], ['right', b.right - inset, mid], ['left', b.left + inset, mid]];
  el.querySelectorAll('*').forEach((k) => {
    if (k.closest('svg') && k.tagName !== 'svg') return;
    const c = k.getBoundingClientRect(), x = c.left + c.width / 2, y = c.top + c.height / 2;
    if (c.width > 3 && c.height > 3 && !pts.some((p) => Math.abs(p[1] - x) < 3 && Math.abs(p[2] - y) < 3)) pts.push([k.getAttribute('class') || k.id || k.tagName, x, y]);
  });
  return pts;
}, sel);

async function press(page, x, y, hold, jitter) {
  if (page.touch) {
    const at = { x, y, id: 1 };
    await page.touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await page.waitForTimeout(hold);
    return page.touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  if (page.setup === 'phone') return page.touchscreen.tap(x, y); // WebKit: Playwright has no long touch there
  await page.mouse.move(x - 3, y);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(hold);
  if (jitter) await page.mouse.move(x + jitter, y + 2, { steps: 3 });
  await page.mouse.up();
}

async function clickChecks(browser, eng, setup) {
  const page = await open(browser, setup);
  if (setup === 'phone' && eng === 'chromium') page.touch = await page.context().newCDPSession(page);
  await goTo(page, 'player');
  await play(page);
  // Downloads running in the background: the same call a progress report makes, 16 times a second
  await page.evaluate(() => setInterval(() => window.onDl({ m: 0, s: 0, p: 1 }), 60));
  const holds = setup === 'phone' ? [120, 300] : [150, 350, 600];
  const ready = async (screen) => {
    await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); });
    await goTo(page, screen);
    if (screen === 'home' && !(await page.locator('.fopt.on[data-k="*"]').count())) await poke(page, '.fopt[data-k="*"]');
    if (await page.locator('.acts.picking').count()) await poke(page, '#afav'); // leave the choosing (its first button is «إلغاء»): there a surah is marked, not played
    await play(page);
    await seekTo(page, 0.5);
    await until(page, () => { const a = document.querySelector('audio'); return !a.seeking && a.readyState > 2; });
  };
  const tally = {};
  const one = async (name, screen, sel, stateFn, pt, hold, jitter) => {
    const before = await page.evaluate(stateFn);
    await press(page, pt[1], pt[2], hold, jitter);
    const ok = await until(page, `(${stateFn})() !== ${JSON.stringify(before)}`, null, 900);
    const t = tally[name] = tally[name] || { n: 0, lost: [] };
    t.n++;
    if (!ok) t.lost.push(`${pt[0]}/${hold}ms`);
  };
  for (const [screen, sel, stateFn] of TARGETS) {
    await ready(screen);
    const pts = await pointsIn(page, sel), name = `${eng} ${setup} ${screen} ${sel}`;
    for (let p = 0; p < pts.length; p++) for (const hold of holds) {
      await ready(screen);
      const now = await pointsIn(page, sel); // the state may have changed its size
      await one(name, screen, sel, stateFn, now[p] || now[0], hold);
    }
  }
  // The rest: a surah while choosing (each press marks or unmarks it, nothing downloads), then «تنزيل», a long press, and a row of the favorite surahs
  await ready('surahs');
  await poke(page, '#apick');
  for (const hold of holds) {
    await one(`${eng} ${setup} surahs choosing .sura`, 'surahs', '.sura[data-n="7"]', () => document.querySelector('.sura[data-n="7"]').classList.contains('sel'), (await pointsIn(page, '.sura[data-n="7"]'))[0], hold);
    await page.waitForTimeout(330);
  }
  if (!(await page.evaluate(() => document.querySelector('.sura[data-n="7"]').classList.contains('sel')))) await poke(page, '.sura[data-n="7"]');
  check(await page.evaluate(() => !/\b(ing|dl)\b/.test(document.querySelector('.sura[data-n="7"]').className)), `${eng} ${setup}: choosing a surah does not download it`);
  await poke(page, '#adl');
  check(await until(page, () => /\b(ing|dl)\b/.test(document.querySelector('.sura[data-n="7"]').className) && !document.querySelector('.acts.picking'), null, 3000), `${eng} ${setup}: «تنزيل» downloads the chosen surah and ends the choosing`);
  if (setup !== 'phone' || page.touch) { // WebKit's phone has no long touch in Playwright
    const pt = (await pointsIn(page, '.sura[data-n="9"]'))[0];
    await press(page, pt[1], pt[2], 650);
    check(await until(page, () => !!document.querySelector('.acts.picking') && document.querySelector('.sura[data-n="9"]').classList.contains('sel') && document.querySelector('#app').className === 'scr-surahs', null, 1500), `${eng} ${setup}: a long press chooses the surah and plays nothing`);
    await poke(page, '#afav');
    check(await until(page, () => !document.querySelector('.acts.picking') && !document.querySelector('.sura.sel'), null, 1500), `${eng} ${setup}: «إلغاء» ends the choosing`);
  }
  if (await page.evaluate(() => /إيقاف/.test(document.querySelector('#adl').textContent))) await poke(page, '#adl'); // stop downloads before reloading
  await page.evaluate(() => localStorage.setItem('quran-fav', '{"r":[],"t":["' + JSON.parse(localStorage.getItem('quran-last')).m + '/9"]}'));
  await page.reload();
  await page.waitForSelector('.f.focus');
  await poke(page, '.fopt[data-k="ft"]');
  await one(`${eng} ${setup} home favorite surah`, 'home', '.row[data-act="favtrack"]', SCR, (await pointsIn(page, '.row[data-act="favtrack"]'))[0], 350);
  await goTo(page, 'home'); // leave that one-surah queue: it has no next
  await page.evaluate(() => setInterval(() => window.onDl({ m: 0, s: 0, p: 1 }), 60)); // the reload stopped it
  const report = () => Object.keys(tally).forEach((k) => {
    const t = tally[k];
    check(!t.lost.length, `${k}: ${t.lost.length} of ${t.n} presses lost (${t.lost.join(', ')})`);
    delete tally[k];
  });
  report();
  // A mouse only: double-click (two quick presses select the label), then press again with a slightly moving hand
  if (setup !== 'phone') for (const act of ['favt', 'order', 'next']) {
    await ready('player');
    const sel = `.btn[data-act="${act}"]`, p = (await pointsIn(page, sel))[0];
    await page.mouse.dblclick(p[1], p[2]);
    await page.waitForTimeout(400);
    await ready('player');
    await one(`${eng} ${setup} after a double-click ${sel}`, 'player', sel, act === 'favt' ? FAV : act === 'next' ? SRC : () => localStorage.getItem('quran-prefs'), p, 250, 9);
    check(await page.evaluate(() => !String(getSelection())), `${eng} ${setup} player ${sel}: a double-click selects its text`);
  }
  report();
  // Progress bars: press jumps there, dragging follows
  for (const [screen, sel] of [['player', '.bar'], ['home', '.mini']]) {
    await ready(screen);
    const b = await page.locator(sel).boundingBox(), y = b.y + b.height / 2;
    const at = (f) => b.x + b.width * (1 - f);
    const near = (f) => until(page, (x) => { const a = document.querySelector('audio'); return Math.abs(a.currentTime / a.duration - x) < 0.02; }, f, 1500);
    await press(page, at(0.25), y, 200);
    check(await near(0.25), `${eng} ${setup} ${screen}: pressing the bar does not jump`);
    await page.mouse.move(at(0.25), y); await page.mouse.down();
    await page.mouse.move(at(0.8), y, { steps: 6 }); await page.waitForTimeout(400); await page.mouse.up();
    check(await near(0.8), `${eng} ${setup} ${screen}: dragging the bar does not follow`);
  }
  // No internet: the player says so and offers retry / next
  for (const act of ['retry', 'next']) {
    await ready('player');
    page.net.broken = true;
    await poke(page, '.btn[data-act="next"]');
    check(await until(page, () => !!document.querySelector('.btn[data-act="retry"]')), `${eng} ${setup}: no error state`);
    page.net.broken = false;
    await page.waitForTimeout(300);
    for (const p of (await pointsIn(page, `.btn[data-act="${act}"]`)).slice(0, 1)) await press(page, p[1], p[2], 350);
    check(await until(page, () => !document.querySelector('.btn[data-act="retry"]') && !document.querySelector('audio').paused), `${eng} ${setup} error state: ${act} does nothing`);
  }
  await page.context().close();
}

// ----- 4. Keyboard -----
const FOCUS = () => { const el = document.querySelector('.f.focus'), b = el.getBoundingClientRect(); return { act: el.getAttribute('data-act'), n: +el.getAttribute('data-n'), i: el.getAttribute('data-i'), x: b.left + b.width / 2, y: b.top + b.height / 2, h: b.height }; };
async function keyChecks(browser, eng, setup) {
  const tag = `${eng} ${setup} keys: `;
  const page = await open(browser, setup);
  const key = async (k) => { await page.keyboard.press(k); await page.waitForTimeout(330); };
  await poke(page, '.fopt[data-k="*"]');
  const a = await page.evaluate(FOCUS);
  await key('ArrowDown');
  const b = await page.evaluate(FOCUS);
  check(b.y > a.y && b.y - a.y < a.h * 1.6 && Math.abs(b.x - a.x) < 12, `${tag}ArrowDown on the reciters skips a row (${Math.round(b.y - a.y)}px, row is ${Math.round(a.h)}px)`);
  await goTo(page, 'surahs');
  for (const [k, want] of [['ArrowLeft', [-1, 0]], ['ArrowDown', [0, 1]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]]]) {
    const a = await page.evaluate(FOCUS);
    await key(k);
    const b = await page.evaluate(FOCUS);
    const dx = Math.abs(b.x - a.x) > 12 ? Math.sign(b.x - a.x) : 0, dy = Math.abs(b.y - a.y) > 12 ? Math.sign(b.y - a.y) : 0;
    check(dx === want[0] && dy === want[1] && Math.abs(b.y - a.y) < a.h * 1.6, `${tag}${k} on the surahs moves from ${a.n} to ${b.n} (${dx},${dy})`);
  }
  for (const d of '112') await page.keyboard.press(d);
  check(await until(page, () => (document.querySelector('.f.focus').getAttribute('data-n') === '112'), null, 2500), tag + 'typing 112 does not go to surah 112');
  await poke(page, '.ssearch .sbox');
  await page.keyboard.type('11');
  await key('Enter');
  for (const d of '112') await page.keyboard.press(d);
  await page.waitForTimeout(1500);
  check((await page.evaluate(FOCUS)).n === 112, tag + 'typing 112 in search results goes to surah ' + (await page.evaluate(FOCUS)).n);
  await key('Enter');
  check((await screenOf(page)) === 'player', tag + 'Enter does not open the surah');
  await play(page);
  await key('Space');
  check(await page.evaluate(PAUSED), tag + 'Space does not pause');
  await key('Space');
  check(!(await page.evaluate(PAUSED)), tag + 'Space does not play');
  await key('Escape');
  check((await screenOf(page)) === 'surahs', tag + 'Esc does not go back');
  await key('Backspace');
  check((await screenOf(page)) === 'home', tag + 'Backspace does not go back');
  await page.context().close();
}
// The player's controls with a remote: starts on play/pause, left/right inside a row, up/down between rows, OK presses
async function tvChecks(browser, eng, setup) {
  const tag = `${eng} ${setup} remote: `;
  const page = await open(browser, setup);
  await goTo(page, 'player');
  await play(page);
  const act = async () => (await page.evaluate(FOCUS)).act;
  const steps = [['', 'toggle'], ['ArrowLeft', 'fwd30'], ['ArrowLeft', 'next'], ['ArrowLeft', 'next'], ['ArrowRight', 'fwd30'], ['ArrowRight', 'toggle'],
    ['ArrowRight', 'back30'], ['ArrowRight', 'prev'], ['ArrowDown', 'favt'], ['ArrowLeft', 'order'], ['ArrowRight', 'favt'], ['ArrowUp', 'toggle'], ['ArrowDown', 'order'], ['ArrowUp', 'toggle']];
  for (const [k, expected] of steps) {
    if (k) await page.keyboard.press(k);
    const got = await act();
    check(got === expected, `${tag}${k || 'start'} lands on ${got}, not ${expected}`);
  }
  const ok = async (path, fn, what) => {
    for (const k of path) await page.keyboard.press(k);
    await seekTo(page, 0.5);
    await until(page, () => !document.querySelector('audio').seeking);
    await page.waitForTimeout(330);
    const before = await page.evaluate(fn);
    await page.keyboard.press('Enter');
    check(await until(page, `(${fn})() !== ${JSON.stringify(before)}`, null, 1500), tag + 'OK does nothing on ' + what);
    await page.waitForTimeout(330);
  };
  await ok([], PAUSED, 'toggle');
  await ok([], PAUSED, 'toggle');
  await ok(['ArrowLeft'], TIME, 'fwd30');
  await ok(['ArrowRight', 'ArrowRight'], TIME, 'back30');
  await ok(['ArrowRight', 'ArrowDown'], FAV, 'favt');
  await ok(['ArrowLeft'], () => localStorage.getItem('quran-prefs'), 'order');
  await ok(['ArrowUp', 'ArrowLeft', 'ArrowLeft'], SRC, 'next');
  check((await act()) === 'next', tag + 'focus leaves «next» after pressing it');
  await page.context().close();
}

(async () => {
  for (const [eng, type] of [['chromium', chromium], ['webkit', webkit]]) {
    if (process.env.ENGINE && process.env.ENGINE !== eng) continue;
    const browser = await type.launch();
    const run = async (kind, label, fn) => {
      if (!want(kind)) return;
      const f0 = failures.length;
      try { await fn(); } catch (e) { check(false, `${label}: ${e.message.split('\n')[0]}`); }
      console.log(`${failures.length === f0 ? 'ok  ' : 'FAIL'} ${label}`);
    };
    await run('overflow', `${eng}: nothing passes the screen edge`, () => overflowChecks(browser, eng));
    await run('sizes', `${eng}: big enough to tap, player fits`, () => sizeChecks(browser, eng));
    for (const s of ['laptop', 'mac', 'phone'].filter((x) => !process.env.SETUP || process.env.SETUP === x)) await run('clicks', `${eng}: every press counts (${s})`, () => clickChecks(browser, eng, s));
    for (const s of ['laptop', 'mac']) await run('keys', `${eng}: keyboard (${s})`, () => keyChecks(browser, eng, s));
    for (const s of ['tv', 'laptop']) await run('tv', `${eng}: player with a remote (${s})`, () => tvChecks(browser, eng, s));
    await browser.close();
  }
  console.log(`${passed} checks passed, ${failures.length} failed`);
  process.exit(failures.length ? 1 : 0);
})();
