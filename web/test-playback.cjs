// Playback must go on until the user pauses. Drives the built phone app in headless Chromium against a local audio server
// that can cut, hang, refuse or lose files (nothing is ever requested from mp3quran.net). All checks run side by side, ~1 min.
//   web/build.sh && python3 -m http.server 8471 --directory web/site
//   PW=/path/to/node_modules/playwright node web/test-playback.cjs [text to pick checks by name]
// Env: URL (default http://localhost:8471/), FFMPEG (default ffmpeg), WORK (folder for the test sound, default the temp folder)
const { chromium } = require(process.env.PW || 'playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const URL_ = process.env.URL || 'http://localhost:8471/';
const file = path.join(process.env.WORK || os.tmpdir(), 'quran-test-40s.mp3');
if (!fs.existsSync(file)) execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=40', '-ac', '1', '-ar', '44100', '-b:a', '128k', file]);
const MP3 = fs.readFileSync(file), KB = 1024; // 40 s at 128 kbit/s = 16 KB a second

const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const must = (ok, what) => { if (!ok) throw new Error(what); };

// The recitation server, one per check. net.down: refuses everything (or one surah: its number). net.limit: sends only the first bytes, then
// net.busy: answers 503 to everything. net.after 'cut' closes the connection or 'hang' goes quiet. net.missing: surahs that are not there. net.lat: answer delay.
async function audioServer() {
  const net = { down: false, busy: false, limit: Infinity, after: 'cut', missing: [], lat: 0, asked: [] };
  const srv = http.createServer(async (q, r) => {
    const n = +/(\d+)\.mp3/.exec(q.url)[1], rg = /bytes=(\d+)-/.exec(q.headers.range || ''), from = rg ? +rg[1] : 0;
    if (q.method === 'GET') net.asked.push(n);
    if (net.lat) await sleep(net.lat);
    if (net.down === true || net.down === n) return q.socket.destroy();
    if (net.busy) { r.writeHead(503, { 'Access-Control-Allow-Origin': '*' }); return r.end('busy'); }
    if (net.missing.includes(n)) { r.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); return r.end('missing'); }
    // Same caching headers as the real server
    r.writeHead(rg ? 206 : 200, { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', Vary: 'accept-encoding',
      'Cache-Control': 'public, max-age=31536000, immutable', ETag: '"t' + n + '"', 'Last-Modified': 'Sun, 27 Sep 2026 17:01:42 GMT',
      'Content-Length': MP3.length - from, ...(rg ? { 'Content-Range': `bytes ${from}-${MP3.length - 1}/${MP3.length}` } : {}) });
    if (net.limit >= MP3.length) return r.end(MP3.subarray(from));
    r.write(MP3.subarray(from, Math.max(from, net.limit)));
    if (net.after === 'cut') setTimeout(() => q.socket.destroy(), 100);
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  net.base = 'http://127.0.0.1:' + srv.address().port;
  net.close = () => { srv.closeAllConnections(); srv.close(); };
  return net;
}

const checks = [];
const check = (name, opt, fn) => checks.push({ name, opt, fn });

async function run(browser, { opt, fn }) {
  const net = await audioServer();
  const ctx = await browser.newContext({ viewport: { width: 412, height: 860 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(({ base, order }) => {
    if (order) localStorage.setItem('quran-prefs', JSON.stringify({ order }));
    let v; // data.js sets RECITERS: point every list at the local server
    Object.defineProperty(window, 'RECITERS', { configurable: true, get: () => v,
      set: x => { x.forEach(r => r.m.forEach(m => { m.s = m.s.replace(/^https:\/\/[^/]+/, base); })); v = x; } });
    window.EV = []; // [event, ms, position, src] of the page's audio element
    ['playing', 'ended', 'waiting', 'error', 'pause'].forEach(e => window.addEventListener(e, x => {
      if (x.target.id === 'audio') EV.push([e, performance.now(), x.target.currentTime, x.target.src]);
    }, true));
  }, { base: net.base, order: opt.order });
  const A = {
    net, ctx, page,
    get: () => page.evaluate(() => { const a = document.querySelector('audio'), l = JSON.parse(localStorage.getItem('quran-last') || '{}');
      return { s: l.s, t: a.currentTime, d: a.duration, playing: !a.paused && !a.ended && a.readyState > 2, paused: a.paused, src: a.src,
        gaveUp: !!document.querySelector('[data-act="retry"]'), status: (document.getElementById('pstat') || {}).textContent,
        next: (document.getElementById('pnext') || {}).textContent }; }),
    until: async (what, sec, test) => { let x; for (const end = Date.now() + sec * 1000; Date.now() < end; await sleep(100)) if (test(x = await A.get())) return x;
      throw new Error('not within ' + sec + ' s: ' + what + ' — now ' + JSON.stringify(x)); },
    playing: (s, sec = 8) => A.until('surah ' + s + ' plays', sec, x => x.s === s && x.playing && x.t > 0.3),
    jump: t => page.evaluate(t => { const a = document.querySelector('audio'); a.currentTime = t < 0 ? a.duration + t : t; }, t),
    events: () => page.evaluate(() => EV),
    press: act => page.click(`[data-act="${act}"]`),
    seed: list => page.evaluate(async ([list, base, bad]) => { // downloaded surahs, stored the way the app stores them
      const c = await caches.open('quran-audio'), m = RECITERS.find(r => r.p && r.m[0].l === '1-114').m[0].i;
      const body = bad ? new Uint8Array(50000).fill(7) : await (await fetch(base + '/200.mp3')).arrayBuffer();
      for (const s of list) await c.put(new URL('audio/' + m + '/' + ('00' + s).slice(-3) + '.mp3', location.href), new Response(body, { headers: { 'Content-Type': 'audio/mpeg' } }));
    }, [list, net.base, opt.bad]).then(() => page.reload()),
    start: async s => { // the way a person does it: reciter, then surah
      const i = await page.evaluate(() => RECITERS.findIndex(r => r.p && r.m[0].l === '1-114'));
      await page.click(`[data-act="reciter"][data-i="${i}"]`);
      await page.click(`[data-act="surah"][data-n="${s}"]`);
    },
  };
  try {
    await page.goto(URL_);
    await page.waitForSelector('[data-act="reciter"]');
    await fn(A);
    must(!errors.length, 'page errors: ' + errors.join(' | '));
  } finally { await ctx.close(); net.close(); }
}

// ----- Track ends -----
check('streamed: the next surah follows without a gap, slow server', {}, async A => {
  A.net.lat = 800;
  await A.start(1); await A.playing(1); await A.jump(-6);
  await A.playing(2, 15);
  const ev = await A.events(), end = ev.find(e => e[0] === 'ended'), go = ev.find(e => e[0] === 'playing' && e[1] > end[1]);
  must(go[1] - end[1] < 400, 'silent for ' + Math.round(go[1] - end[1]) + ' ms between two surahs');
});
check('downloaded, offline: the next one is switched to at once, and the last goes round to the first', {}, async A => {
  await A.seed([1, 2, 5]); await A.start(1); await A.ctx.setOffline(true);
  await A.playing(1);
  await A.page.evaluate(() => { const a = document.querySelector('audio'); window.SW = []; // runs after the app's own listener
    let was = a.src; a.addEventListener('ended', () => { SW.push(a.src !== was); was = a.src; }); });
  await A.jump(-5); await A.playing(2, 15);
  await A.jump(-5); await A.playing(5, 15);
  await A.jump(-5); await A.playing(1, 15);
  const x = await A.get(), sw = await A.page.evaluate(() => SW);
  must(/^blob:/.test(x.src), 'not played from the downloaded copy: ' + x.src);
  must(sw.join() === 'true,true,true', 'the next file was not ready when a surah ended: ' + sw);
});
check('end of the list, ascending: 114 -> 1', {}, async A => {
  await A.start(114);
  const x = await A.playing(114);
  must(/الفاتحة/.test(x.next), 'next-up line: ' + x.next);
  await A.jump(-2); await A.playing(1);
});
check('end of the list, descending: 1 -> 114', { order: 'desc' }, async A => {
  await A.start(1); await A.playing(1); await A.jump(-2); await A.playing(114);
});
check('repeat: the same surah again', { order: 'repeat' }, async A => {
  await A.start(3); await A.playing(3); await A.jump(-2);
  await A.until('starts again', 8, x => x.s === 3 && x.playing && x.t > 0.3 && x.t < 5);
});
check('stop after the surah: it ends there, and play starts it again', { order: 'stop' }, async A => {
  await A.start(3); await A.playing(3); await A.jump(-2);
  await A.until('ends and stays', 8, x => x.s === 3 && !x.playing && x.paused && /انتهت السورة/.test(x.status));
  await sleep(3000);
  const x = await A.get();
  must(x.s === 3 && !x.playing, 'it went on: ' + JSON.stringify(x));
  await A.press('toggle');
  await A.until('starts again', 8, y => y.s === 3 && y.playing && y.t > 0.3 && y.t < 5);
});

// ----- Network trouble -----
const cutAt10s = async A => { // plays its first 10 s, then the connection dies. Returns where the sound stopped
  A.net.limit = 160 * KB;
  await A.start(1); await A.playing(1);
  A.net.down = true;
  await A.until('runs dry', 15, x => !x.playing && x.t > 7);
  return (await A.get()).t;
};
const goesOnAt = async (A, at, sec) => {
  const n = (await A.events()).length;
  A.net.limit = Infinity; A.net.down = false;
  const x = await A.until('goes on by itself', sec, x => x.playing && x.t > at + 1);
  const back = (await A.events()).slice(n).filter(e => e[0] === 'playing')[0];
  must(x.s === 1 && x.t < at + 6 && back[2] > at - 1.5, 'stopped at ' + at + ', went on at ' + (back && back[2]) + ' of surah ' + x.s);
};
check('dead connection for 35 s mid-surah (the phone still says "online"): goes on from the same place', {}, async A => {
  const at = await cutAt10s(A);
  await sleep(35000);
  const x = await A.get();
  must(!x.gaveUp, 'gave up: ' + x.status);
  must(/إعادة الاتصال/.test(x.status), 'status line: ' + x.status);
  await goesOnAt(A, at, 20);
});
check('offline for 35 s mid-surah: goes on within 3 s of coming back online', {}, async A => {
  A.net.limit = 160 * KB;
  await A.start(1); await A.playing(1); await A.ctx.setOffline(true);
  await A.until('runs dry', 15, x => !x.playing && x.t > 7);
  const at = (await A.get()).t;
  await sleep(35000);
  must(!(await A.get()).gaveUp, 'gave up: ' + (await A.get()).status);
  A.net.limit = Infinity; await A.ctx.setOffline(false);
  await goesOnAt(A, at, 3);
});
check('the server goes quiet mid-surah without closing: asks again by itself', {}, async A => {
  A.net.limit = 160 * KB; A.net.after = 'hang';
  await A.start(1); await A.playing(1);
  await A.until('runs dry', 15, x => !x.playing && x.t > 7);
  const at = (await A.get()).t;
  A.net.limit = Infinity; // new requests are fine, the old one stays quiet
  await goesOnAt(A, at, 32);
});
check('connection lost in the last second: moves on, does not start the surah over', {}, async A => {
  A.net.limit = MP3.length - 4 * KB; A.net.after = 'hang';
  await A.start(1); await A.playing(1); await A.jump(-5);
  await A.until('runs dry', 15, x => !x.playing && x.t > 38);
  A.net.limit = Infinity;
  await A.playing(2, 32);
  must(!(await A.events()).some((e, i) => i > 1 && e[0] === 'playing' && /001\.mp3/.test(e[3]) && e[2] < 30), 'the surah started over');
});
check('dead connection when a surah ends: waits for the next one, does not skip it', {}, async A => {
  A.net.down = 2; // from the start, so that it can't be made ready early either
  await A.start(1); await A.playing(1); await A.jump(-2);
  await A.until('moves to surah 2', 8, x => x.s === 2);
  await sleep(14000);
  must(A.net.asked.filter(n => n === 2).length > 3, 'did not keep asking for surah 2: ' + A.net.asked);
  must((await A.get()).s === 2, 'skipped to surah ' + (await A.get()).s);
  A.net.down = false;
  await A.playing(2, 18);
});
check('page frozen by the phone while reconnecting: goes on when it is woken', {}, async A => {
  const at = await cutAt10s(A), cdp = await A.ctx.newCDPSession(A.page);
  await sleep(17000);
  await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
  await sleep(20000);
  A.net.limit = Infinity; A.net.down = false;
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });
  await goesOnAt(A, at, 18);
});

// ----- Broken files -----
check('a file missing on the server is skipped', {}, async A => {
  A.net.missing = [2];
  await A.start(1); await A.playing(1); await A.jump(-2);
  await A.playing(3, 15);
});
check('the server is in trouble for a while (503): waits for it, skips nothing, never gives up', {}, async A => {
  await A.start(1); await A.playing(1); // surah 2 is made ready meanwhile, so it still plays; surah 3 is the one that can't load
  A.net.busy = true;
  await A.jump(-2); await A.playing(2, 15); await A.jump(-2);
  await A.until('surah 3 is asked for', 15, x => x.s === 3);
  await sleep(12000);
  const x = await A.get();
  must(x.s === 3 && !x.gaveUp, 'did not stay on surah 3: ' + JSON.stringify(x));
  A.net.busy = false;
  await A.playing(3, 20);
});
check('several missing in a row: error screen, and its retry button works', {}, async A => {
  A.net.missing = [2, 3, 4, 5, 6];
  await A.start(1); await A.playing(1); await A.jump(-2);
  await A.until('gives up', 30, x => x.gaveUp);
  must(A.net.asked.every(n => n < 5), 'went on asking: ' + A.net.asked);
  A.net.missing = [];
  await A.press('retry');
  await A.playing((await A.get()).s);
});
check('unreadable download: streamed instead', { bad: true }, async A => {
  await A.seed([1]); await A.start(1);
  must(!/^blob:/.test((await A.playing(1, 10)).src), 'played a broken file?');
});
check('unreadable download, offline: skipped', { bad: true }, async A => {
  await A.seed([1]);
  await A.start(1); await A.ctx.setOffline(true);
  await A.until('gives up, nothing else is downloaded', 15, x => x.gaveUp);
});

// ----- The user (or the phone) pauses -----
const signs = A => A.page.evaluate(() => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); });
check('pause while reconnecting stays paused, then play goes on from the same place', {}, async A => {
  const at = await cutAt10s(A);
  await A.until('reconnecting', 40, x => /إعادة الاتصال/.test(x.status));
  await A.press('toggle');
  A.net.limit = Infinity; A.net.down = false;
  await signs(A); await sleep(20000); await signs(A); await sleep(1500);
  const x = await A.get();
  must(x.paused && !x.gaveUp, 'started again after a pause: ' + JSON.stringify(x));
  await A.press('toggle');
  await goesOnAt(A, at, 5);
});
check('a call pauses it: stays paused until the phone or the user resumes it', {}, async A => {
  await A.start(1); await A.playing(1);
  await A.page.evaluate(() => document.querySelector('audio').pause());
  await signs(A); await sleep(3000); await signs(A); await sleep(500);
  must((await A.get()).paused, 'started by itself');
  await A.page.evaluate(() => document.querySelector('audio').play());
  await A.jump(-2); await A.playing(2);
});
check('lock screen: says playing / paused, and its picture exists', {}, async A => {
  const ms = () => A.page.evaluate(() => navigator.mediaSession.playbackState);
  await A.start(1); await A.playing(1);
  must(await ms() === 'playing', await ms());
  await A.jump(-2); await A.playing(2);
  must(await ms() === 'playing', await ms());
  const art = await A.page.evaluate(() => Promise.all(navigator.mediaSession.metadata.artwork.map(a => fetch(a.src).then(r => a.src + ' ' + r.status))));
  must(art.length && art.every(x => / 200$/.test(x)), 'pictures: ' + art);
  await A.press('toggle'); await sleep(300);
  must(await ms() === 'paused', await ms());
});

(async () => {
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.mp3quran.net 127.0.0.1:1'] }); // never the real server
  const pick = checks.filter(c => c.name.includes(process.argv[2] || ''));
  let bad = 0;
  await Promise.all(pick.map((c, i) => sleep(i * 700).then(() => run(browser, c)).then( // one after the other: python's server drops connections in a rush
    () => console.log('ok    ' + c.name), e => { bad++; console.log('FAIL  ' + c.name + '\n      ' + e.message.split('\n')[0]); })));
  await browser.close();
  console.log(bad ? bad + ' of ' + pick.length + ' failed' : 'all ' + pick.length + ' ok');
  process.exit(bad ? 1 : 0);
})();
