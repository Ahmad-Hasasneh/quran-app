var VERSION = '1.7.4'; // the same as in appinfo.json (test_app.js checks)

// ---------- Pure logic (tested by test_app.js) ----------

// '1-3,5,7-8' -> [1,2,3,5,7,8]  (build_data.py compresses surah_list into ranges)
function parseList(s) {
  var out = [];
  s.split(',').forEach(function (p) {
    var ab = p.split('-'), a = +ab[0], b = ab.length > 1 ? +ab[1] : a;
    for (var n = a; n <= b; n++) out.push(n);
  });
  return out;
}

function pad2(n) { return (n < 10 ? '0' : '') + n; }
function pad3(n) { return ('00' + n).slice(-3); }
function audioUrl(server, n) { return server.replace(/\/?$/, '/') + pad3(n) + '.mp3'; }

// What plays when a surah ends: ascending = the next one, descending = the previous one, repeat = the same one,
// stop = nothing: the recitation ends with this surah.
var ORDERS = ['asc', 'desc', 'repeat', 'stop'];
function afterEnd(order) { return order === 'desc' ? -1 : order === 'repeat' ? 0 : 1; }

// Index of the next playable item after i in direction dir (1 or -1; 0 = i itself), or -1 if none.
// Past either end it goes round to the other one, back to i itself if nothing else can play.
// ok(j) says whether item j can play (offline on the Mac: only downloaded surahs).
function pickNext(len, i, dir, ok) {
  if (!dir) return i >= 0 && i < len && ok(i) ? i : -1;
  if (i < 0 && dir < 0) i = 0; // not in the list: start from its end
  for (var n = 1; n <= len; n++) {
    var j = (i + dir * n + len) % len;
    if (ok(j)) return j;
  }
  return -1;
}

// Milliseconds to wait before automatic attempt n (1, 2, …): 1 s, 2, 4, 8, then every 15 s for as long as it takes.
function backoff(n) { return Math.min(15000, 1000 * Math.pow(2, n - 1)); }

// Playback failed: 'retry' = connection trouble, same track again; 'skip' = the file itself is missing or broken;
// 'probe' = can't tell (a missing file and a dead connection give the same error), ask the server for a sign of life.
// code: MediaError code, 0 = no error, just no data. fails: errors in a row, this one included.
// played: this track has started before. reached: the server answered, or isn't needed (a downloaded file).
function afterFail(code, fails, played, reached) {
  if (!code || fails < 2) return 'retry';
  if (played) return code === 3 && fails > 2 ? 'skip' : 'retry'; // 3 = can't be decoded; anything else is the connection
  return reached ? 'skip' : 'probe';
}

// Search: compare Arabic loosely — no diacritics or tatweel, أ/إ/آ = ا, ة = ه, ى = ي, no spaces, ٠-٩ = 0-9.
function norm(t) {
  return String(t).replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, function (c) { return c.charCodeAt(0) - 0x660; }).replace(/\s+/g, '').toLowerCase();
}
// A reciter's name matches the typed text when every typed word is somewhere in it: «عبد الباسط» finds «عبدالباسط عبدالصمد».
function nameHas(name, typed) {
  var n = norm(name);
  return String(typed || '').split(/\s+/).map(norm).every(function (w) { return n.indexOf(w) >= 0; });
}
// Surah numbers in `list` that match the typed query: digits = number starting with them, otherwise part of the name.
function matchList(list, q, nameOf) {
  q = norm(q || '');
  if (!q) return list;
  return list.filter(function (n) { return /^\d+$/.test(q) ? String(n).indexOf(q) === 0 : norm(nameOf(n)).indexOf(q) >= 0; });
}

// Favorites: add x to the list, or take it out if it's already there.
function toggleIn(list, x) {
  var i = list.indexOf(x);
  return i < 0 ? list.concat([x]) : list.slice(0, i).concat(list.slice(i + 1));
}

function fmtTime(sec) {
  sec = isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? h + ':' + pad2(m) + ':' + pad2(s) : m + ':' + pad2(s);
}

// Focus movement over stacked sections, each a grid of `len` items in `cols` columns.
// pos = { s: section, i: item }. Layout is RTL: item 0 sits on the right, so the
// Right arrow goes to the previous item and Left to the next. Never leaves a valid item.
function move(sections, pos, dir, pageRows) {
  var sec = sections[pos.s], cols = sec.cols, i = pos.i, col = i % cols;
  var row = Math.floor(i / cols), lastRow = Math.floor((sec.len - 1) / cols);
  if (dir === 'left' || dir === 'right') {
    var j = i + (dir === 'left' ? 1 : -1);
    return j >= 0 && j < sec.len && Math.floor(j / cols) === row ? { s: pos.s, i: j } : pos;
  }
  if (dir === 'pagedown' || dir === 'pageup') {
    var k = i + cols * (pageRows || 5) * (dir === 'pagedown' ? 1 : -1);
    return { s: pos.s, i: k >= sec.len ? sec.len - 1 : k < 0 ? col : k };
  }
  if (dir === 'down') {
    if (i + cols < sec.len) return { s: pos.s, i: i + cols };
    if (row < lastRow) return { s: pos.s, i: sec.len - 1 };
    if (pos.s + 1 < sections.length) {
      var nx = sections[pos.s + 1];
      return { s: pos.s + 1, i: Math.min(col, nx.cols - 1, nx.len - 1) };
    }
    return pos;
  }
  if (dir === 'up') {
    if (row > 0) return { s: pos.s, i: i - cols };
    if (pos.s > 0) {
      var p = sections[pos.s - 1], start = Math.floor((p.len - 1) / p.cols) * p.cols;
      return { s: pos.s - 1, i: Math.min(start + Math.min(col, p.cols - 1), p.len - 1) };
    }
  }
  return pos;
}

// Letter index for the reciters screen: popular block first, then the first reciter of
// each letter. reciters[i] = { k: normalized first letter, p: 1 if popular }.
function letterChips(reciters) {
  var chips = [], last = null;
  reciters.forEach(function (r, i) {
    var k = r.p ? '*' : r.k;
    if (k !== last) chips.push({ k: k, i: i });
    last = k;
  });
  return chips;
}
function chipFor(chips, idx) {
  var c = 0;
  for (var j = 0; j < chips.length; j++) if (chips[j].i <= idx) c = j;
  return c;
}

// ----- Magic Remote pointer (same in the Quran, timer and adhkar apps) -----

// One OK press with the pointer showing can arrive as a click, a keydown 13, or both.
// A click and a keydown 13 within 300 ms of each other are the same press: act on the first only.
// last = { src: 'key' | 'click', t } of the press that acted (or null). Returns { act, last }.
function okGate(last, src, now) {
  if (last && last.src !== src && now - last.t < 300) return { act: false, last: null };
  return { act: true, last: { src: src, t: now } };
}

// Section/item position of a focusable element (secs[s].items is array-like), or null.
function posOf(secs, el) {
  if (!el) return null;
  for (var s = 0; s < secs.length; s++) {
    var i = Array.prototype.indexOf.call(secs[s].items, el);
    if (i >= 0) return { s: s, i: i };
  }
  return null;
}

// ----- Screen saver (same in all four apps) -----

// Before starting its screen saver the TV asks every subscribed app:
// { "state": "Active", "timestamp": "…" }. Reply ack:false (refuse) while we are on screen,
// ack:true once hidden. Returns the responseScreenSaverRequest params, or null for other messages.
function screenSaverReply(msg, clientName, visible) {
  var j;
  try { j = typeof msg === 'string' ? JSON.parse(msg) : msg; } catch (e) { return null; }
  if (!j || j.timestamp === undefined) return null;
  return { clientName: clientName, ack: !visible, timestamp: j.timestamp };
}

// Keep the TV's screen saver away while this app is in the foreground.
// tvpower is a private-ish API but open to developer-mode apps on webOS 22 (verified on the TV).
function keepScreenOn(appId) {
  if (typeof PalmServiceBridge === 'undefined') return;
  var sub = null, ack = null;
  var call = function (method, params, cb) {
    var b = new PalmServiceBridge();
    if (cb) b.onservicecallback = cb;
    b.call('luna://com.webos.service.tvpower/power/' + method, JSON.stringify(params));
    return b;
  };
  var sync = function () {
    if (!document.hidden && !sub) {
      sub = call('registerScreenSaverRequest', { subscribe: true, clientName: appId }, function (m) {
        var r = screenSaverReply(m, appId, !document.hidden);
        if (!r) return;
        ack = call('responseScreenSaverRequest', r); // keep a reference until the next one
        window.screenSaverRefused = (window.screenSaverRefused || 0) + (r.ack ? 0 : 1); // for debugging
      });
    } else if (document.hidden && sub) {
      sub.cancel(); sub = null; // the TV may sleep normally while we're in the background
    }
  };
  document.addEventListener('visibilitychange', sync);
  document.addEventListener('webOSRelaunch', sync);
  sync();
}

// Which manual install steps fit this browser, where it has no install prompt of its own
// (ua = navigator.userAgent, touch = navigator.maxTouchPoints). A wrong guess is fine: every sheet ends with a way out.
function installKind(ua, touch) {
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1); // an iPad calls itself a Mac
  if (/FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Snapchat|musical_ly|\bLine\/|; wv\)/.test(ua) || (ios && !/Safari\//.test(ua))) return 'inapp';
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo/.test(ua) ? 'ios' : 'safari';
  if (/Android/.test(ua)) return 'android';
  if (/Firefox/.test(ua)) return 'firefox';
  return /Macintosh/.test(ua) && !/Chrome\//.test(ua) ? 'mac' : 'desktop';
}

if (typeof module !== 'undefined') {
  module.exports = { VERSION: VERSION, installKind: installKind, nameHas: nameHas, parseList: parseList, audioUrl: audioUrl, afterEnd: afterEnd, pickNext: pickNext, backoff: backoff, afterFail: afterFail, toggleIn: toggleIn, norm: norm, matchList: matchList,
    fmtTime: fmtTime, move: move, letterChips: letterChips, chipFor: chipFor,
    okGate: okGate, posOf: posOf, screenSaverReply: screenSaverReply };
} else {
  // ---------- Browser / TV / Mac ----------
  keepScreenOn('com.hasasneh.quran');
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var audio = $('audio');
  // Every in-place update goes through these two, and they touch the page only when something really changed: replacing
  // the element under a mouse between press and release makes the browser drop the click.
  var put = function (el, h) { if (el && el.putHtml !== h) { el.putHtml = h; el.innerHTML = h; } };
  var describe = function (el, t) { // what an icon button does, for the mouse tooltip and screen readers
    if (el && el.title !== t) { el.title = t; el.setAttribute('aria-label', t); }
  };
  // Button icons, drawn on a 24×24 grid. Time runs right to left here, so "next" and "forward" point left.
  var ICONS = {
    play: '<path class="s" d="M8 5v14l11-7z"/>',
    pause: '<path class="s" d="M7.5 5.5h2v13h-2zM14.5 5.5h2v13h-2z"/>',
    next: '<path class="s" d="M18.5 6v12L9.5 12z"/><path d="M5.5 6v12"/>',
    prev: '<path class="s" d="M5.5 6v12l9-6z"/><path d="M18.5 6v12"/>',
    fwd30: '<path d="M12 4.5a8.5 8.5 0 1 1-8.5 8.5"/><path class="s" d="M12 1.7v5.6L8 4.5z"/><text x="12" y="16.2">30</text>',
    back30: '<path d="M12 4.5a8.5 8.5 0 1 0 8.5 8.5"/><path class="s" d="M12 1.7v5.6l4-2.8z"/><text x="12" y="16.2">30</text>',
    heart: '<path d="M12 20.2S3.5 15.3 3.5 9.3A4.7 4.7 0 0 1 12 6.6a4.7 4.7 0 0 1 8.5 2.7c0 6-8.5 10.9-8.5 10.9z"/>',
    asc: '<path d="M17.5 4.5v15m-3-3 3 3 3-3M10.5 6H8M10.5 12H5.5M10.5 18H3"/>',
    desc: '<path d="M17.5 4.5v15m-3-3 3 3 3-3M10.5 6H3M10.5 12H5.5M10.5 18H8"/>',
    repeat: '<path d="m17 2.5 3 3-3 3M20 5.5H8a4 4 0 0 0-4 4v1.5M7 21.5l-3-3 3-3M4 18.5h12a4 4 0 0 0 4-4V13"/><path d="m11 10.5 1.5-1v5"/>',
    retry: '<path d="M12 4.5a8 8 0 1 1-8 8"/><path class="s" d="M12 1.7v5.6L8 4.5z"/>',
    down: '<path d="M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 19.5h14"/>',
    stop: '<path class="s" d="M7 7h10v10H7z"/>',
    trash: '<path d="M4.5 6.5h15M9.5 6V4h5v2M6.5 6.5l1 13h9l1-13M10.2 10.5v5M13.8 10.5v5"/>',
    pick: '<path d="M12 6.5H3.5M12 12H3.5M12 17.5H3.5M15.5 6.5 17.2 8l3.3-3.5M15.5 17.5l1.7 1.5 3.3-3.5"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    back: '<path d="M4.5 12h15M13.5 6l6 6-6 6"/>' // drawn, not the → letter: fonts place that letter differently
  };
  var icon = function (k, cls) { return '<svg class="ic' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[k] + '</svg>'; };
  var heart = function (on) { return icon('heart', on ? 'on' : ''); };
  var label = function (t) { return '<span class="lb">' + t + '</span>'; };
  // The Mac app (../mac) adds a native bridge for downloads; without it this is the TV app, unchanged.
  // Three homes for one page: the LG TV (remote, no downloads), the Mac app (native bridge for downloads), and the
  // phone web app (index.html sets QURAN_PHONE; downloads go to the browser's Cache Storage). APP = Mac or phone.
  var MACAPP = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.quran);
  var PHONE = !!window.QURAN_PHONE;
  var APP = MACAPP || PHONE;
  var TOUCH = PHONE && !!window.matchMedia && matchMedia('(pointer: coarse)').matches; // a phone or tablet, not a laptop browser
  if (APP) document.documentElement.className = 'mac' + (PHONE ? ' phone' : '');
  var load = function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  var store = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  var KEY = 'quran-last';

  var prefs = load('quran-prefs') || {};
  if (ORDERS.indexOf(prefs.order) < 0) prefs.order = 'asc';
  var ORDER_NAMES = { asc: 'تصاعدي', desc: 'تنازلي', repeat: 'تكرار السورة', stop: 'توقف بعد السورة' };
  var f0 = load('quran-fav') || {};
  var fav = { r: Array.isArray(f0.r) ? f0.r : [], t: Array.isArray(f0.t) ? f0.t : [] }; // reciter ids, 'moshafId/surah'
  var saveFav = function () { store('quran-fav', fav); };
  var BYM = {}; // moshaf id -> { r, m } (moshaf ids are unique across reciters)
  RECITERS.forEach(function (r) { r.m.forEach(function (m) { BYM[m.i] = { r: r, m: m }; }); });
  var tkey = function (m, s) { return m.i + '/' + s; };
  var favTracks = function () {
    return fav.t.map(function (k) {
      var p = String(k).split('/'), x = BYM[p[0]], s = +p[1];
      return x && nums(x.m).indexOf(s) >= 0 ? { r: x.r, m: x.m, s: s } : null;
    }).filter(Boolean);
  };

  // ----- Downloads (Mac only) -----
  var DL = {};   // moshaf id -> { surah: 1 } saved on this Mac
  var ING = {};  // 'moshafId/surah' -> percent, while queued or downloading
  var dlNote = '';
  var native = function (msg) { return PHONE ? phoneNative(msg) : window.webkit.messageHandlers.quran.postMessage(msg); };

  // ----- Phone downloads: same commands as the Mac bridge, files kept in Cache Storage -----
  var AUDIO = 'quran-audio', pq = [], prun = {};
  var akey = function (m, s) { return new URL('audio/' + m + '/' + pad3(s) + '.mp3', location.href).href; };
  var ppump = function () {
    while (Object.keys(prun).length < 3 && pq.length) (function (j) {
      var k = j.m + '/' + j.s, ctl = window.AbortController ? new AbortController() : null;
      prun[k] = ctl || {};
      fetch(j.u, ctl ? { signal: ctl.signal } : {}).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var total = +res.headers.get('Content-Length') || 0, got = 0, last = -1, parts = [], rd = res.body.getReader();
        var pump = function () {
          return rd.read().then(function (x) {
            if (x.done) return new Blob(parts, { type: 'audio/mpeg' });
            parts.push(x.value); got += x.value.length;
            var p = total ? Math.floor(got * 100 / total) : 0;
            if (p !== last && prun[k]) { last = p; window.onDl({ m: j.m, s: j.s, p: p }); }
            return pump();
          });
        };
        return pump();
      }).then(function (blob) {
        if (!prun[k]) return; // cancelled meanwhile
        return caches.open(AUDIO).then(function (c) {
          return c.put(akey(j.m, j.s), new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }));
        }).then(function () { delete prun[k]; window.onDl({ m: j.m, s: j.s, done: true }); });
      }).catch(function () {
        if (prun[k]) { delete prun[k]; window.onDl({ m: j.m, s: j.s, error: true }); }
      }).then(ppump);
    })(pq.shift());
  };
  var phoneNative = function (msg) {
    var m = msg.m;
    if (msg.cmd === 'list') return caches.open(AUDIO).then(function (c) { return c.keys(); }).then(function (keys) {
      var out = {};
      keys.forEach(function (r) {
        var x = /audio\/(\d+)\/(\d+)\.mp3$/.exec(r.url);
        if (x) (out[x[1]] = out[x[1]] || []).push(+x[2]);
      });
      return out;
    });
    if (msg.cmd === 'download') {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); // ask the phone not to clear them
      msg.files.forEach(function (f) { pq.push({ m: m, s: f[0], u: f[1] }); });
      ppump();
    } else if (msg.cmd === 'cancel') {
      var hit = function (s) { return msg.s === undefined || s === msg.s; };
      pq = pq.filter(function (j) { return !(j.m === m && hit(j.s)); });
      for (var k in prun) {
        var p = k.split('/');
        if (+p[0] === m && hit(+p[1])) { if (prun[k].abort) prun[k].abort(); delete prun[k]; }
      }
    } else if (msg.cmd === 'remove') {
      return caches.open(AUDIO).then(function (c) {
        return Promise.all(msg.s.map(function (s) { return c.delete(akey(m, s)); }));
      });
    }
    return Promise.resolve(true);
  };
  var isLocal = function (m, s) { return !!(DL[m.i] && DL[m.i][s]); };
  var offline = function () { return APP && !navigator.onLine; };
  var canPlay = function (m, s) { return !offline() || isLocal(m, s); };
  var dlCount = function (m) { return DL[m.i] ? Object.keys(DL[m.i]).length : 0; };
  var ingCount = function (m) { var n = 0; for (var k in ING) if (k.indexOf(m.i + '/') === 0) n++; return n; };
  var download = function (m, list) {
    list = list.filter(function (s) { return !isLocal(m, s) && ING[tkey(m, s)] === undefined; });
    if (!list.length) return;
    list.forEach(function (s) { ING[tkey(m, s)] = 0; });
    dlNote = '';
    native({ cmd: 'download', m: m.i, files: list.map(function (s) { return [s, m.x ? m.x[s - 1][1] : audioUrl(m.s, s)]; }) });
  };
  var cancelDl = function (m, s) {
    native(s ? { cmd: 'cancel', m: m.i, s: s } : { cmd: 'cancel', m: m.i });
    for (var k in ING) if (s ? k === tkey(m, s) : k.indexOf(m.i + '/') === 0) delete ING[k];
  };
  var removeDl = function (m, list) {
    native({ cmd: 'remove', m: m.i, s: list });
    list.forEach(function (s) { if (DL[m.i]) delete DL[m.i][s]; });
  };
  // Called by the Mac app: { m, s, p } progress, { m, s, done: true } saved, { m, s, error: true } failed
  window.onDl = function (e) {
    var k = e.m + '/' + e.s;
    if (e.done) { delete ING[k]; (DL[e.m] = DL[e.m] || {})[e.s] = 1; }
    else if (e.error) { if (ING[k] !== undefined) dlNote = 'تعذّر تنزيل بعض السور — تحقّق من الإنترنت'; delete ING[k]; }
    else if (ING[k] !== undefined) ING[k] = e.p;
    markSurahs();
  };

  var CHIPS = letterChips(RECITERS);
  var st = { screen: 'home', reciter: null, moshaf: null, focus: {}, filter: '*', pick: false, sel: {} }; // pick: choosing surahs; sel: the chosen ones
  // Filter panel: popular, all, favorites, (downloads), then one entry per first letter
  var HEART = '<span class="heart">♥</span> ';
  var FILTERS = [{ k: '*', t: '<span class="star">★</span> المشهورون' }, { k: 'all', t: 'كل القرّاء' }, { k: 'fr', t: HEART + 'القرّاء المفضلون' },
    { k: 'ft', t: HEART + 'السور المفضلة' }].concat(APP ? [{ k: 'dl', t: '<span class="dli">↓</span> المحمّلة' }] : []);
  var TITLES = { all: 'كل القرّاء', '*': 'القرّاء المشهورون', fr: 'القرّاء المفضلون', ft: 'السور المفضلة', dl: 'التلاوات المحمّلة' };
  var EMPTY = { fr: 'لم تُضف أي قارئ بعد — افتح صفحة القارئ واختر «أضف للمفضلة»',
    ft: 'لم تُضف أي سورة بعد — اختر «مفضّلة» أثناء الاستماع إلى السورة',
    dl: 'لا توجد تلاوات محمّلة بعد — افتح صفحة القارئ واختر «تنزيل الكل» أو «اختر للتنزيل»' };
  var LETTERS = CHIPS.filter(function (c) { return c.k !== '*'; }).map(function (c) { return c.k; });
  var inFilter = function (r, k) {
    return k === 'all' || (k === '*' ? r.p : k === 'fr' ? fav.r.indexOf(r.i) >= 0
      : k === 'dl' ? r.m.some(function (m) { return dlCount(m) > 0; }) : k === 'ft' ? false : r.k === k);
  };
  var countIn = function (k) { return k === 'ft' ? favTracks().length : RECITERS.filter(function (r) { return inFilter(r, k); }).length; };
  var now = null;          // loaded track: { r, m, s, q: queue of { r, m, s }, fav: queue is the favorites }
  var err = '', pendingSeek = 0, lastSave = 0, waitTimer = null;
  var ui = { secs: [], pos: { s: 0, i: 0 } };
  var lastPop = 0, digits = '', digitTimer = null;

  var findSaved = function () {
    var v = load(KEY);
    if (!v) return null;
    var r = RECITERS.filter(function (x) { return x.i === v.r; })[0];
    var m = r && r.m.filter(function (x) { return x.i === v.m; })[0];
    if (!m || nums(m).indexOf(v.s) < 0) return null;
    return { r: r, m: m, s: v.s, t: v.t || 0 };
  };
  var saveNow = function (s, t) {
    if (now) store(KEY, { r: now.r.i, m: now.m.i, s: s || now.s, t: Math.floor(t === undefined ? pos() : t) });
  };
  var suraName = function (n) { return 'سورة ' + SUWAR[n - 1]; };
  // A list is either surahs (m.l, '1-114') or named clips (m.x = [[title, mp3 url or YouTube id], …], m.yt = YouTube)
  var nums = function (m) { return m.x ? m.x.map(function (x, j) { return j + 1; }) : parseList(m.l); };
  var tname = function (m, n) { return m.x ? m.x[n - 1][0] : suraName(n); };
  // YouTube clips play in YouTube's own player: a window on the Mac, the YouTube app on the TV
  var openYT = function (id) {
    pause();
    if (PHONE) return window.open('https://www.youtube.com/watch?v=' + id);
    if (APP) return native({ cmd: 'youtube', id: id });
    if (typeof PalmServiceBridge !== 'undefined') new PalmServiceBridge().call('luna://com.webos.applicationManager/launch',
      JSON.stringify({ id: 'youtube.leanback.v4', params: { contentTarget: 'https://www.youtube.com/tv?v=' + id } }));
  };
  var tilawat = function (n) { return n === 1 ? 'تلاوة واحدة' : n === 2 ? 'تلاوتان' : n <= 10 ? n + ' تلاوات' : n + ' تلاوة'; };

  // ----- Install and update (phone web app only) -----
  var bip = null;      // the browser's own install prompt, kept for our button
  var upd = false;     // a newer version is ready: show «تحديث»
  var swReg = null, wantReload = '', reloading = false;
  var standalone = function () { return matchMedia('(display-mode: standalone)').matches || !!navigator.standalone; };
  // The button shows in every browser tab and never inside the installed app. Nothing is remembered: a tab cannot know later
  // whether the app is still on the phone (Chrome on Android goes on saying "installed" after it is removed), and a
  // missing button is worse than a spare one.
  var installedNow = false; // installed during this visit
  var canInstall = function () { return PHONE && !installedNow && !standalone(); };
  var setInstalled = function (yes) {
    installedNow = yes;
    refreshTop();
  };
  var reloadOnce = function () { if (!reloading) { reloading = true; location.reload(); } };
  // The waiting worker takes over, then controllerchange (below) reloads. why: 'tap' = the button, 'open' = silently at startup
  var takeUpdate = function (why) {
    wantReload = why;
    if (now) saveNow(); // «متابعة الاستماع» carries on from this second
    setTimeout(function () { // the worker takes over within moments; if it is held up, the button still works,
      if (why === 'tap') return reloadOnce();
      wantReload = ''; upd = true; refreshTop(); // and a late silent update turns into the button
    }, 4000);
    if (swReg && swReg.waiting) swReg.waiting.postMessage('take');
    else reloadOnce(); // another window already let it take over
  };
  // Ask an installed worker which build it belongs to. Pages come from the network first, so on a fresh open the page is
  // usually the new version already: then its worker just takes over, with no button and no reload.
  var seeWorker = function (w, opening) {
    var ch = new MessageChannel();
    ch.port1.onmessage = function (e) {
      if (e.data <= window.QURAN_BUILD) return w.postMessage('take');
      if (opening && !now) return takeUpdate('open');
      upd = true;
      refreshTop();
    };
    w.postMessage('build', [ch.port2]);
  };
  var startUpdates = function () {
    var sw = navigator.serviceWorker;
    sw.addEventListener('controllerchange', function () {
      if (wantReload === 'tap' || (wantReload && !now)) reloadOnce(); // never by itself once something is playing
      else if (sw.controller) seeWorker(sw.controller); // e.g. updated from another window
    });
    // After the page and its fonts are in: a worker still serving files when it is replaced can hold on for another 30 seconds
    document.fonts.ready.then(function () { return sw.register('sw.js'); }).then(function (reg) {
      swReg = reg;
      var watch = function (w) {
        if (w) w.addEventListener('statechange', function () { if (w.state === 'installed' && reg.active) seeWorker(w); });
      };
      var check = function () { reg.update().catch(function () {}); }; // offline: next time
      if (reg.waiting) seeWorker(reg.waiting, true);
      watch(reg.installing);
      reg.addEventListener('updatefound', function () { watch(reg.installing); });
      check();
      setInterval(check, 30 * 60000);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) check(); });
    }).catch(function () {}); // no worker (private window…): the app still works online
  };
  if (PHONE) {
    window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); bip = e; setInstalled(false); });
    window.addEventListener('appinstalled', function () { bip = null; setInstalled(true); if (st.screen === 'install') history.back(); });
    if (navigator.serviceWorker) startUpdates();
  }
  var install = function () {
    if (!bip) return go('install'); // no prompt here: show the steps
    var p = bip;
    bip = null; // a prompt works once; the browser sends a new one if the user said no
    p.prompt();
    p.userChoice.then(function (c) { if (c.outcome === 'accepted') setInstalled(true); });
  };

  // ----- Screens: each section is .sec[data-cols] holding focusable .f items -----
  // Header buttons: «تحديث» on every screen; on the home screen also «تثبيت التطبيق» and «عن التطبيق»
  var atHome = function () { return st.screen === 'home' || st.screen === 'install'; }; // the install sheet lies over the home screen
  var topBtns = function () {
    var home = atHome();
    return (upd ? '<div class="f hbtn gold" data-act="update" role="button">تحديث</div>'
      : home && canInstall() ? '<div class="f hbtn gold" data-act="install" role="button">تثبيت التطبيق</div>' : '') +
      (home ? '<div class="f hbtn habout" data-act="about" role="button" aria-label="عن التطبيق"><span class="hi">i</span><span class="hl">عن التطبيق</span></div>' : '');
  };
  var refreshTop = function () { // the buttons come and go without redrawing the screen
    var j = secIndex('top'), sec = ui.secs[j];
    if (!sec) return;
    sec.el.innerHTML = topBtns();
    sec.items = sec.el.querySelectorAll('.f');
    if (ui.pos.s === j) setFocus({ s: j, i: Math.max(0, Math.min(ui.pos.i, sec.items.length - 1)) }, true);
  };
  var header = function (title) {
    var back = APP && !atHome() ? '<span class="hback" role="button" title="رجوع" aria-label="رجوع">' + icon('back') + '</span>' : '';
    return '<header><div class="ht">' + back + '<h1>' + esc(title) + '</h1></div>' +
      '<div class="sec hbtns" data-cols="9" data-name="top">' + topBtns() + '</div><div class="np" id="np"></div></header>';
  };
  var footer = function (t) { return '<footer>' + t + '</footer>'; };

  // Rows for the home list: search results (any reciter whose name contains the typed text), else the chosen filter
  var homeList = function () {
    var q = norm(st.q || ''), rows = [];
    var rrow = function (r, i) {
      var d = 0;
      if (APP) r.m.forEach(function (m) { d += dlCount(m); });
      return '<div class="f row' + (r.p ? ' pop' : '') + '" data-act="reciter" data-i="' + i + '"><span class="av">' +
        esc(r.n.trim().charAt(0)) + '</span><div class="tx"><div class="nm">' + esc(r.n) + '</div><div class="sub">' +
        (r.p ? '<span class="star">★</span> ' : '') + (fav.r.indexOf(r.i) >= 0 ? HEART : '') + tilawat(r.m.length) +
        (d ? ' · ' + d + ' محمّلة' : '') + '</div></div><span class="chev"></span></div>';
    };
    if (q) RECITERS.forEach(function (r, i) { if (nameHas(r.n, st.q)) rows.push(rrow(r, i)); });
    else if (st.filter === 'ft') rows = favTracks().map(function (t, j) {
      return '<div class="f row" data-act="favtrack" data-i="' + j + '"><span class="av num">' + t.s + '</span><div class="tx"><div class="nm">' +
        esc(tname(t.m, t.s)) + '</div><div class="sub">' + esc(t.r.n) + (t.r.m.length > 1 ? ' · ' + esc(t.m.n) : '') +
        '</div></div><span class="chev"></span></div>';
    });
    else RECITERS.forEach(function (r, i) { if (inFilter(r, st.filter)) rows.push(rrow(r, i)); });
    return { rows: rows, title: q ? 'نتائج البحث' : TITLES[st.filter] || 'قرّاء حرف «' + st.filter + '»',
      empty: q ? 'لا يوجد قارئ بهذا الاسم' : EMPTY[st.filter] };
  };
  var surahCards = function (m) {
    var playing = now && now.m === m ? now.s : 0;
    return matchList(nums(m), st.sq, function (n) { return tname(m, n); }).map(function (n) {
      return '<div class="f sura' + (n === playing ? ' playing' : '') + '" data-act="surah" data-n="' + n + '">' +
        '<span class="num">' + n + '</span><span class="nm">' + esc(m.x ? m.x[n - 1][0] : SUWAR[n - 1]) + '</span><span class="badge"></span></div>';
    }).join('');
  };

  var renderHome = function () {
    var sv = findSaved(), h = header('القرآن الكريم');
    if (sv) {
      var live = now && now.r === sv.r && now.m === sv.m;
      h += '<div class="sec" data-cols="1" data-name="resume"><div class="f resume" data-act="resume">' +
        '<div class="r1"><span class="ico play"></span>' + (live ? 'العودة إلى المشغل' : 'متابعة الاستماع') + '</div>' +
        '<div class="r2">' + esc(tname(sv.m, sv.s)) + ' · ' + esc(sv.r.n) +
        (sv.t > 5 ? ' · <span class="ltr">' + fmtTime(sv.t) + '</span>' : '') + '</div></div></div>';
    }
    h += '<div class="browse"><aside class="rail"><div class="sec fmain" data-cols="1" data-name="fmain">' +
      FILTERS.map(function (f) {
        return '<div class="f fopt' + (st.filter === f.k ? ' on' : '') + '" data-act="filter" data-k="' + f.k + '"><span>' +
          f.t + '</span><span class="cnt">' + countIn(f.k) + '</span></div>';
      }).join('') + '</div><div class="sec fletters" data-cols="6" data-name="fletters">' + LETTERS.map(function (k) {
        return '<div class="f fl' + (st.filter === k ? ' on' : '') + '" data-act="filter" data-k="' + k + '">' + k + '</div>';
      }).join('') + '</div></aside>';
    var L0 = homeList();
    h += '<section class="listwrap"><div class="lhead" id="lhead">' + L0.title + '<span class="cnt">' + L0.rows.length + '</span></div>' +
      '<div class="sec search" data-cols="1" data-name="search"><label class="f sbox" data-act="search"><span class="sico"></span>' +
      '<input id="q" type="search" autocomplete="off" enterkeyhint="search" placeholder="ابحث عن قارئ…" value="' + esc(st.q || '') + '"></label></div>' +
      '<div class="empty" id="empty"' + (L0.rows.length ? ' hidden' : '') + '>' + (L0.empty || '') + '</div>' +
      '<div class="scroll" id="scroll"><div class="sec list" data-cols="2" data-name="list">' + L0.rows.join('') + '</div></div></section></div>';
    h += footer(APP ? 'الأسهم و<b>Enter</b> للتنقل · <b>مسافة</b> للتشغيل والإيقاف · <b>Esc</b> للرجوع'
      : '<b>يمين</b> للوحة التصفية واختيار حرف · <b>CH</b> للتنقل السريع في القائمة');
    return { html: h, focus: sv ? { n: 'resume', i: 0 } : { n: 'list', i: 0 } };
  };

  var renderSurahs = function () {
    var r = st.reciter, m = st.moshaf, list = nums(m), h = header(r.n), playing = now && now.m === m ? now.s : 0;
    var dlable = APP && !m.yt, nacts = dlable ? 3 : 1;
    h += '<div class="toprow"><div class="subhead">' + esc(m.n) + ' · ' + list.length + (m.x ? ' مقطعاً' : ' سورة') +
      (m.yt ? ' · تُفتح في يوتيوب' : '') + ' <span class="dlnote" id="dlnote"></span></div>' +
      '<div class="sec ssearch" data-cols="1" data-name="ssearch"><label class="f sbox" data-act="search"><span class="sico"></span>' +
      '<input id="sq" type="search" autocomplete="off" enterkeyhint="search" placeholder="' + (m.x ? 'ابحث في المقاطع…' : 'ابحث عن سورة أو رقمها…') +
      '" value="' + esc(st.sq || '') + '"></label></div>' +
      '<div class="sec acts" data-cols="' + nacts + '" data-name="acts"><div class="f abtn" role="button" data-act="favr" id="afav"></div>' +
      (dlable ? '<div class="f abtn" role="button" data-act="dlall" id="adl"></div><div class="f abtn" role="button" data-act="pick" id="apick"></div>' : '') +
      '</div></div>';
    if (r.m.length > 1) {
      var cols = Math.min(r.m.length, 4);
      h += '<div class="sec mchips" data-cols="' + cols + '" data-name="moshaf" style="grid-template-columns:repeat(' +
        cols + ',1fr)">' + r.m.map(function (x, j) {
          return '<div class="f mchip' + (x === m ? ' sel' : '') + '" data-act="moshaf" data-i="' + j + '">' + esc(x.n) + '</div>';
        }).join('') + '</div>';
    }
    var gc = m.x ? 2 : 6; // named clips get wide cards
    var cards = surahCards(m);
    h += '<div class="empty" id="sempty"' + (cards ? ' hidden' : '') + '>لا توجد سورة بهذا الاسم أو الرقم</div>' +
      '<div class="scroll" id="scroll"><div class="sec grid g' + gc + '" data-cols="' + gc + '" data-name="surahs">' + cards +
      '</div></div><div class="digits" id="digits"></div>';
    h += footer(APP ? 'اكتب رقم السورة للانتقال إليها · <b>Esc</b> للرجوع'
      : 'أدخل رقم السورة من الريموت للانتقال إليها · <b>زر القنوات CH</b> للتنقل السريع');
    var at = matchList(list, st.sq, function (n) { return tname(m, n); }).indexOf(playing);
    return { html: h, focus: { n: 'surahs', i: at < 0 ? 0 : at } };
  };

  var renderPlayer = function () {
    if (!now) return renderHome();
    var h = header('القرآن الكريم') + '<div class="pl">' +
      '<div class="pr">' + esc(now.r.n) + '</div>' +
      '<div class="ps' + (now.m.x ? ' long' : '') + '">' + esc(tname(now.m, now.s)) + '</div>' +
      '<div class="pm">' + esc(now.m.n) + (now.fav ? ' · من السور المفضلة' : '') + '</div>' +
      '<div class="status" id="pstat"></div>' +
      '<div class="bar seekbar"><div id="pfill"></div><div id="pknob"></div><div class="tip ltr"></div></div>' +
      '<div class="times"><span id="pcur" class="ltr"></span><span id="pdur" class="ltr"></span></div>';
    var btn = function (act, html, cls, t) {
      return '<div class="f btn ' + cls + '" role="button" data-act="' + act + '"' + (t ? ' title="' + t + '" aria-label="' + t + '"' : '') + '>' + html + '</div>';
    };
    h += err
      ? '<div class="sec ctrls" data-cols="2" data-name="ctrls">' + btn('retry', icon('retry') + label('إعادة المحاولة'), 'pill main') +
        btn('next', icon('next') + label('السورة التالية'), 'pill') + '</div>'
      : '<div class="sec ctrls" data-cols="5" data-name="ctrls">' + btn('prev', icon('prev'), 'round', 'السورة السابقة') +
        btn('back30', icon('back30'), 'round', 'رجوع 30 ثانية') + btn('toggle', '', 'round main') +
        btn('fwd30', icon('fwd30'), 'round', 'تقديم 30 ثانية') + btn('next', icon('next'), 'round', 'السورة التالية') + '</div>' +
        '<div class="sec ctrls extras" data-cols="2" data-name="extras">' + btn('favt', '', 'pill') + btn('order', '', 'pill') + '</div>';
    h += '<div class="nextup" id="pnext"></div>' + (TOUCH && !prefs.nohint && !err ? '<div class="sec hint" data-cols="1" data-name="hint">' +
      '<span>يمكنك إطفاء الشاشة وستستمر التلاوة</span><div class="f hx" data-act="nohint" role="button" aria-label="إخفاء">✕</div></div>' : '') + '</div>';
    h += footer(APP ? '<b>مسافة</b> للتشغيل والإيقاف · <b>Esc</b> لاختيار سورة أخرى'
      : 'أزرار التشغيل والإيقاف والتقديم في الريموت تعمل هنا · <b>رجوع</b> لاختيار سورة أخرى');
    return { html: h, focus: { n: 'ctrls', i: err ? 0 : 2 } };
  };

  // ----- About: tips and sources, only what is true on this device -----
  var REPO = 'github.com/quran-murattal/quran-app', SITE = 'quran-murattal.github.io';
  // [title, text, address, link text if not the address]
  var tips = function () {
    return [
      // Always here in the phone build, whatever the top button does: no dead end
      PHONE && ['ثبّت التطبيق', 'إن لم يكن التطبيق على شاشتك الرئيسية، فاضغط هنا لتثبيته، ليفتح مثل أي تطبيق آخر.', '', '', 'install'],
      TOUCH && ['أطفئ الشاشة واستمع', 'تستمر التلاوة والشاشة مطفأة، أو وأنت تستخدم تطبيقاً آخر.'],
      TOUCH && ['تحكّم من شاشة القفل', 'شغّل وأوقف وانتقل بين السور من شاشة القفل أو من الإشعارات، دون فتح التطبيق.'],
      MACAPP && ['من لوحة المفاتيح', 'المسافة للتشغيل والإيقاف، والأسهم وEnter للتنقل والاختيار، وEsc للرجوع.'],
      !APP && ['أزرار الريموت', 'أزرار التشغيل والإيقاف والتقديم والترجيع تعمل في كل الصفحات. كل ضغطة تقديم أو ترجيع بثلاثين ثانية.'],
      !APP && ['تنقّل أسرع', 'زر القنوات CH ينقلك بسرعة في القوائم الطويلة. وفي صفحة القارئ اكتب رقم السورة لتصل إليها مباشرة.'],
      !APP && ['اختر القارئ بحرفه', 'في الصفحة الرئيسية اضغط السهم الأيمن للوصول إلى لوحة التصفية، ثم اختر أول حرف من اسم القارئ.'],
      APP && ['استمع بلا إنترنت', 'افتح صفحة القارئ واختر «تنزيل الكل»، أو اضغط مطولاً على أي سورة لتحديد ما تريد ثم اضغط «تنزيل». تجد ما نزّلته تحت «المحمّلة» في الصفحة الرئيسية.'],
      ['احفظ ما تحب', 'اضغط القلب في صفحة القارئ أو أثناء الاستماع إلى السورة. تجد مفضلتك في الصفحة الرئيسية.'],
      ['ترتيب التشغيل والتكرار', 'من زر الترتيب في المشغّل اختر الترتيب التصاعدي أو التنازلي، أو كرّر السورة نفسها، أو اجعل التلاوة تتوقف عند نهاية السورة.'],
      ['بحث سهل', 'اكتب الاسم كما تعرفه، فالهمزات والتشكيل لا تؤثر. ويمكنك البحث عن السورة برقمها، مثل ٦٧ لسورة الملك.'],
      ['أكمل من حيث توقفت', 'يتذكّر التطبيق آخر سورة استمعت إليها وموضعك فيها. اضغط «متابعة الاستماع» للعودة إليها.'],
      PHONE && ['التحديثات', 'عندما تصدر نسخة جديدة يظهر زر «تحديث» في الأعلى. اضغطه متى شئت: تتوقف التلاوة لحظة، ثم اضغط «متابعة الاستماع». وتبقى تنزيلاتك ومفضلتك كما هي.']
    ].filter(Boolean);
  };
  var sources = function () {
    return [
      ['التلاوات والقرّاء', 'التلاوات وأسماء القرّاء والسور من موقع mp3quran.net، وتصلك التلاوة مباشرة من خوادمه. جزى الله القائمين عليه خير الجزاء. وحقوق التلاوات لقرّائها وناشريها.', 'www.mp3quran.net'],
      ['تلاوات من مكتبات أخرى', 'تلاوة القارئ سلمان المطيري من مكتبة «أرشيف الإنترنت»، وتصلك مباشرة من خوادمها.', 'archive.org/details/salman-obaid-al-mutairi'],
      ['الخطوط', 'خط «أميري» للعناوين وأسماء السور، وخط «نوتو كوفي عربي» لبقية النصوص، والشعار بخط «عارف رقعة». كلها خطوط حرة برخصة SIL OFL' +
        (APP ? '.' : '، ويحمّلها التلفاز من Google Fonts.'), 'fonts.google.com'],
      ['مجاني وبلا إعلانات', 'لا حساب ولا إعلانات ولا أدوات تتبّع. مفضلتك وإعداداتك' + (APP ? ' وتنزيلاتك' : '') + ' محفوظة على جهازك فقط.'],
      ['الكود مفتوح', 'يمكن لأي شخص الاطلاع على كود التطبيق واستخدامه وتطويره، برخصة MIT.', REPO],
      PHONE ? ['على الماك وتلفاز LG', 'للتطبيق نسخة للماك ونسخة لتلفاز LG. تجدهما مجاناً في صفحة الإصدارات.', REPO + '/releases/latest', 'صفحة الإصدارات']
        : ['على الجوال', 'افتح هذا العنوان في متصفح الجوال، ثم اضغط «تثبيت التطبيق».', SITE],
      !PHONE && [MACAPP ? 'على تلفاز LG' : 'على الماك', 'تجد أحدث نسخة مجاناً في صفحة الإصدارات.', REPO + '/releases/latest']
    ].filter(Boolean);
  };
  var link = function (addr, text) { return '<a href="https://' + addr + '" target="_blank" rel="noopener">' + (text || addr) + '</a>'; };
  var renderAbout = function () {
    var src = st.tab === 'sources', cols = PHONE ? 1 : 2;
    var tab = function (k, t, on) { return '<div class="f mchip' + (on ? ' sel' : '') + '" data-act="tab" data-k="' + k + '">' + t + '</div>'; };
    var h = header('عن التطبيق') + '<div class="abtop"><div class="sec mchips" data-cols="2" data-name="tabs">' + tab('tips', 'نصائح', !src) +
      tab('sources', 'المصادر', src) + '</div><div class="abver">الإصدار <span class="ltr">' + VERSION + '</span></div></div>' +
      '<div class="scroll" id="scroll"><div class="sec list" data-cols="' + cols + '" data-name="cards">' + (src ? sources() : tips()).map(function (c) {
        // Links open on the phone only: the Mac window and the TV would leave the app or do nothing, so they show the address
        return '<div class="f acard' + (c[4] ? ' go' : '') + '"' + (c[4] ? ' role="button" data-act="' + c[4] + '"' : PHONE && c[2] ? ' data-act="link"' : '') + '><div class="nm">' + c[0] + '</div><div class="sub">' + c[1] + '</div>' +
          (c[2] ? '<div class="addr ltr">' + (PHONE ? link(c[2], c[3]) : c[2]) + '</div>' : '') + '</div>';
      }).join('') + '</div></div>' + footer(APP ? '<b>Esc</b> للرجوع' : '<b>الأسهم</b> للتنقل · <b>OK</b> لاختيار القسم · <b>رجوع</b> للصفحة الرئيسية');
    return { html: h, focus: { n: 'tabs', i: src ? 1 : 0 } };
  };

  // ----- Install steps, for browsers without an install prompt: a sheet over the home screen -----
  var STEPS = {
    safari: ['اضغط زر المشاركة (مربع يخرج منه سهم إلى الأعلى). إن لم تره، فافتح القائمة ⋯ أولاً.', 'اختر «إضافة إلى الشاشة الرئيسية».', 'اضغط «إضافة»، ثم افتح التطبيق من الشاشة الرئيسية.'],
    ios: ['اضغط زر المشاركة في المتصفح.', 'اختر «إضافة إلى الشاشة الرئيسية»، ثم «إضافة».', 'إن لم تجد هذا الخيار، فانسخ الرابط وافتحه في Safari.'],
    android: ['افتح قائمة المتصفح (⋮ أو ☰).', 'اختر «تثبيت» أو «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».', 'أكّد الإضافة، ثم افتح التطبيق من الشاشة الرئيسية.'],
    inapp: ['أنت الآن داخل تطبيق آخر. افتح قائمته (⋮ أو ⋯) واختر «فتح في المتصفح».', 'إن لم تجد هذا الخيار، فانسخ الرابط والصقه في Chrome أو Safari.', 'اضغط هناك «تثبيت التطبيق» من جديد.'],
    mac: ['من شريط القوائم في أعلى الشاشة افتح «ملف» (File).', 'اختر «إضافة إلى Dock» (Add to Dock).', 'اضغط «إضافة»، ثم افتح التطبيق من Dock.'],
    firefox: ['التثبيت على الكمبيوتر يعمل من Chrome أو Edge: انسخ الرابط وافتحه في أحدهما.', 'اضغط هناك «تثبيت التطبيق» من جديد.'],
    desktop: ['اضغط أيقونة التثبيت في شريط العنوان، أو افتح قائمة المتصفح وابحث عن «تثبيت».', 'أكّد التثبيت.', 'إن كان التطبيق مثبّتاً من قبل، فستجده بين تطبيقات جهازك.']
  };
  var renderInstall = function () {
    var k = installKind(navigator.userAgent, navigator.maxTouchPoints || 0);
    return { html: renderHome().html + '<div class="sheet"><div class="sbody" role="dialog" aria-label="تثبيت التطبيق"><h2>تثبيت التطبيق</h2><ol>' +
      STEPS[k].map(function (s) { return '<li>' + s + '</li>'; }).join('') + '</ol>' +
      (k === 'mac' || k === 'firefox' || k === 'desktop' ? '<p>على الماك يمكنك أيضاً ' + link(REPO + '/releases/latest', 'تنزيل تطبيق الماك') + '.</p>' : '') +
      '<p>لم تنجح الخطوات؟ افتح هذا الرابط في Chrome، أو في Safari على الآيفون والآيباد:</p><div class="addr ltr">' + SITE + '</div>' +
      '<div class="sec sbtns" data-cols="2" data-name="sheet"><div class="f hbtn gold" data-act="close" role="button">حسناً</div>' +
      (navigator.clipboard ? '<div class="f hbtn" data-act="copy" role="button">نسخ الرابط</div>' : '') + '</div></div></div>',
      focus: { n: 'sheet', i: 0 } };
  };

  var show = function (screen, fresh) {
    if ((screen === 'surahs' && !st.reciter) || (screen === 'player' && !now)) screen = 'home'; // Back after a reload
    var cur = ui.secs[ui.pos.s];
    if (st.screen && cur) st.focus[st.screen] = { n: cur.name, i: ui.pos.i }; // by section name: sections can come and go
    st.screen = screen;
    dragF = null; dragBar = null; // a new screen ends any drag
    var out = screen === 'surahs' && st.reciter ? renderSurahs() : screen === 'player' ? renderPlayer()
      : screen === 'about' ? renderAbout() : screen === 'install' && PHONE ? renderInstall() : renderHome();
    $('app').innerHTML = out.html;
    $('app').className = 'scr-' + screen;
    ui.secs = [].slice.call((document.querySelector('.sheet') || document).querySelectorAll('.sec')).map(function (el) {
      return { el: el, name: el.getAttribute('data-name'), cols: +el.getAttribute('data-cols'), items: el.querySelectorAll('.f') };
    });
    var f = !fresh && st.focus[screen], si = f ? secIndex(f.n) : -1;
    var p = si >= 0 && f.i < ui.secs[si].items.length ? { s: si, i: f.i } : { s: secIndex(out.focus.n), i: out.focus.i };
    ui.pos = { s: -1, i: -1 };
    setFocus(p);
    if (!focused()) setFocus(railPos()); // e.g. an empty favorites list
    markSurahs();
    updatePlayer();
  };
  var go = function (screen) { history.pushState({ screen: screen }, ''); show(screen); };

  var focused = function () { var s = ui.secs[ui.pos.s]; return s && s.items[ui.pos.i]; };
  var ensureVisible = function (el, top) {
    var box = $('scroll');
    if (!box || !box.contains(el)) return;
    var y = el.offsetTop, m = 24;
    if (top) box.scrollTop = y - 14;
    else if (y - m < box.scrollTop) box.scrollTop = y - m;
    else if (y + el.offsetHeight + m > box.scrollTop + box.clientHeight) box.scrollTop = y + el.offsetHeight + m - box.clientHeight;
  };
  // pointer: focus came from the Magic Remote cursor / mouse, so don't scroll the list out from under it
  var setFocus = function (p, pointer) {
    var sec = p && ui.secs[p.s], el = sec && sec.items[p.i];
    if (!el) return;
    var old = focused();
    if (old) old.classList.remove('focus');
    ui.pos = p;
    el.classList.add('focus');
    if (!pointer) ensureVisible(el);
  };
  var secIndex = function (name) {
    for (var j = 0; j < ui.secs.length; j++) if (ui.secs[j].name === name) return j;
    return -1;
  };
  var railPos = function () { return posOf(ui.secs, document.querySelector('.rail .on')) || { s: secIndex('fmain'), i: 0 }; };

  var nav = function (dir) {
    var cur = ui.secs[ui.pos.s];
    if (!cur) return;
    if (PHONE) ui.secs.forEach(function (x) { // this layout changes with the window: count the columns really on screen
      var n = 1, mid = function (el) { return el.offsetTop + el.offsetHeight / 2; };
      while (n < x.items.length && Math.abs(mid(x.items[n]) - mid(x.items[0])) < 4) n++;
      x.cols = n;
    });
    if (cur.name === 'extras' && dir === 'up') return setFocus({ s: secIndex('ctrls'), i: 2 }); // back to play/pause
    if (st.screen === 'home') {
      var nm = cur.name, L = secIndex('list'), R = secIndex('resume');
      var toList = function (p) { return ui.secs[L].items.length ? setFocus(p) : setFocus(railPos()); };
      var np = move(ui.secs.map(function (x) { return { len: x.items.length, cols: x.cols }; }), ui.pos, dir, 4);
      var stuck = np.s === ui.pos.s && np.i === ui.pos.i;
      var S = secIndex('search');
      if ((nm === 'fmain' || nm === 'fletters') && dir === 'left' && stuck) return setFocus(ui.secs[L].items.length ? st.listPos || { s: L, i: 0 } : { s: S, i: 0 });
      if (nm === 'search') {
        if (dir === 'up') return setFocus({ s: R >= 0 ? R : secIndex('top'), i: 0 });
        if (dir === 'right') return setFocus(railPos());
        if (dir === 'down') return toList({ s: L, i: 0 });
        return;
      }
      if (nm === 'fletters' && dir === 'down' && np.s !== ui.pos.s) return;
      if (nm === 'list' && dir === 'right' && ui.pos.i % cur.cols === 0) {
        st.listPos = ui.pos;
        return setFocus(railPos());
      }
      if (nm === 'list' && dir === 'up' && ui.pos.i < cur.cols) return setFocus({ s: S, i: 0 });
      if (dir === 'down' && (nm === 'resume' || (nm === 'top' && R < 0))) return setFocus({ s: S, i: 0 });
    }
    if (st.screen === 'about' && cur.name === 'cards' && dir === 'up' && ui.pos.i < cur.cols) return setFocus({ s: secIndex('tabs'), i: st.tab === 'sources' ? 1 : 0 });
    setFocus(move(ui.secs.map(function (s) { return { len: s.items.length, cols: s.cols }; }), ui.pos, dir, 4));
  };

  var activate = function () {
    var el = focused();
    if (!el) return;
    var act = el.getAttribute('data-act'), i = +el.getAttribute('data-i'), m = st.moshaf;
    if (act === 'resume') return resume();
    if (act === 'about') return go('about');
    if (act === 'tab') {
      st.tab = el.getAttribute('data-k');
      st.focus.about = { n: 'tabs', i: ui.pos.i };
      st.screen = null; // re-render in place, keeping focus on the tab
      return show('about');
    }
    if (act === 'link') return window.open(el.querySelector('a').href, '_blank', 'noopener');
    if (act === 'install') return install();
    if (act === 'close') return back();
    if (act === 'copy') return navigator.clipboard.writeText('https://' + SITE + '/').then(function () { el.textContent = 'تم النسخ ✓'; },
      function () { el.textContent = 'حدّد الرابط وانسخه'; });
    if (act === 'update') {
      if (Object.keys(ING).length && !confirm('سيتوقف التنزيل الجاري. هل تريد التحديث الآن؟')) return;
      return takeUpdate('tap');
    }
    if (act === 'nohint') { prefs.nohint = true; store('quran-prefs', prefs); return show('player', true); }
    if (act === 'search') return el.querySelector('input').focus(); // on the TV this opens the on-screen keyboard
    if (act === 'filter') {
      st.q = '';
      st.filter = el.getAttribute('data-k');
      st.focus.home = { n: 'list', i: 0 }; st.listPos = null;
      st.screen = null; // re-render home with the new filter, focus on its first reciter
      return show('home');
    }
    if (act === 'reciter') {
      var r = RECITERS[i];
      if (st.reciter !== r) st.focus.surahs = null;
      if (st.reciter !== r) st.sq = '';
      st.reciter = r; st.pick = false; st.sel = {};
      st.moshaf = now && now.r === r ? now.m : r.m[0];
      return go('surahs');
    }
    if (act === 'favtrack') {
      var ft = favTracks(), t = ft[i];
      if (!t) return;
      playTrack(t.r, t.m, t.s, 0, ft, true);
      return go('player');
    }
    if (act === 'moshaf') {
      st.moshaf = st.reciter.m[i]; st.pick = false; st.sel = {};
      st.focus.surahs = { n: 'moshaf', i: i };
      st.screen = null; // re-render in place, keeping focus on the chip
      return show('surahs');
    }
    // While choosing surahs the three buttons are: cancel · download the chosen · delete the chosen. Nothing downloads before that.
    if (act === 'favr') {
      if (st.pick) return endPick();
      fav.r = toggleIn(fav.r, st.reciter.i); saveFav(); return markSurahs();
    }
    if (act === 'pick') {
      if (!st.pick) { st.pick = true; st.sel = {}; return markSurahs(); }
      var del = picked(m).del;
      if (!del.length) return;
      if (!st.confirmDel) { st.confirmDel = true; setTimeout(function () { st.confirmDel = false; markSurahs(); }, 3000); return markSurahs(); }
      del.forEach(function (n) { if (ING[tkey(m, n)] !== undefined) cancelDl(m, n); });
      removeDl(m, del.filter(function (n) { return isLocal(m, n); }));
      return endPick();
    }
    if (act === 'dlall' && st.pick) {
      var want = picked(m).dl;
      if (!want.length) return;
      download(m, want);
      return endPick();
    }
    if (act === 'dlall') {
      var all = nums(m);
      if (ingCount(m)) cancelDl(m);
      else if (dlCount(m) < all.length) download(m, all);
      else if (!st.confirmDel) { st.confirmDel = true; setTimeout(function () { st.confirmDel = false; markSurahs(); }, 3000); }
      else { st.confirmDel = false; removeDl(m, all); }
      return markSurahs();
    }
    if (act === 'surah') {
      var n = +el.getAttribute('data-n');
      if (st.pick) { // choosing: a press only marks it; the buttons above then download or delete what is marked
        if (st.sel[n]) delete st.sel[n]; else st.sel[n] = 1;
        return markSurahs();
      }
      if (m.yt) return openYT(m.x[n - 1][1]);
      playTrack(st.reciter, m, n, 0);
      return go('player');
    }
    if (act === 'toggle') return toggle();
    if (act === 'retry') return playTrack(now.r, now.m, now.s, pendingSeek || audio.currentTime, now.q, now.fav);
    if (act === 'next' || act === 'prev') return step(act === 'next' ? 1 : -1);
    if (act === 'back30' || act === 'fwd30') return seek(act === 'fwd30' ? 30 : -30);
    if (act === 'favt') { fav.t = toggleIn(fav.t, tkey(now.m, now.s)); saveFav(); return updatePlayer(); }
    if (act === 'order') {
      prefs.order = ORDERS[(ORDERS.indexOf(prefs.order) + 1) % ORDERS.length];
      store('quran-prefs', prefs);
      return updatePlayer();
    }
  };

  // ----- Back: webOS calls history.back() itself; fall back to doing it if it didn't -----
  var back = function () {
    if (st.screen === 'home') return; // first screen: let the system handle Back (exit)
    if (st.screen === 'surahs' && st.pick) return endPick(); // Esc / the back arrow: leave the choosing first
    if (APP) return history.back();
    var t0 = Date.now();
    if (t0 - lastPop < 400) return;
    setTimeout(function () { if (lastPop < t0) history.back(); }, 250);
  };
  window.addEventListener('popstate', function (e) {
    lastPop = Date.now();
    show((e.state && e.state.screen) || 'home');
  });

  // ----- Playback -----
  // Once started, the recitation goes on until the user pauses: errors and stalls are retried from the same place, a broken
  // file is skipped, and the next track is made ready before this one ends. A phone with its screen off slows timers down
  // and may freeze a page that stays silent, so all this hangs on media / network / visibility events, with few timers.
  var wantPlay = false;                  // from play until pause (by the user, or by the phone: a call, another app's sound)
  var recon = false;                     // reconnecting by itself (status line)
  var loaded = false;                    // the audio element has the current track (metadata at least)
  var tries = 0, fails = 0, skipped = 0; // in a row: automatic reloads, errors, broken files
  var failAt = 0, retryTimer = null;
  var blobs = {};                        // phone: track key -> blob URL of a downloaded file (the one playing, the one after it)
  var nextKey = '', warm = null;         // the track made ready, and the spare audio element that preloads it
  var fromStore = false;                   // phone: a downloaded file is being read from storage
  var isPaused = function () { return audio.paused && !recon && !(fromStore && wantPlay); }; // after an error the browser itself sets audio.paused
  var pos = function () { return loaded ? audio.currentTime : pendingSeek; };
  var urlOf = function (m, s) { return m.x ? m.x[s - 1][1] : audioUrl(m.s, s); };
  var getBlob = function (m, s) { // a downloaded file, from Cache Storage
    var k = tkey(m, s);
    return caches.open(AUDIO).then(function (c) { return c.match(akey(m.i, s)); }).then(function (res) { return res.blob(); })
      .then(function (b) { return blobs[k] = blobs[k] || URL.createObjectURL(b); });
  };
  var play = function () {
    wantPlay = true;
    watch();
    var p = audio.play();
    if (p && p.catch) p.catch(function () {}); // failures arrive as 'error' events
  };
  var halt = function () { wantPlay = recon = false; clearTimeout(waitTimer); clearTimeout(retryTimer); retryTimer = null; };
  var pause = function () { halt(); audio.pause(); session(); updatePlayer(); };
  // Load the current track and play it from pendingSeek
  var loadNow = function () {
    var t = now, m = t.m, s = t.s, k = tkey(m, s), local = isLocal(m, s) && !(fails && navigator.onLine); // copy unreadable? stream it
    clearTimeout(retryTimer); retryTimer = null;
    loaded = false; nextKey = '';
    var go2 = function (src) {
      if (now !== t) return; // another track was chosen meanwhile
      fromStore = false;
      audio.src = src;
      audio.load();
      for (var b in blobs) if (b !== k) { URL.revokeObjectURL(blobs[b]); delete blobs[b]; }
      if (wantPlay) play();
    };
    if (PHONE && local) {
      if (blobs[k]) go2(blobs[k]); // made ready: no gap
      else { fromStore = true; getBlob(m, s).then(go2, function () { go2(urlOf(m, s)); }); }
    } else go2(MACAPP && local ? '../audio/' + m.i + '/' + pad3(s) + '.mp3' : urlOf(m, s));
  };
  var reload = function () { pendingSeek = pos(); tries = tries || 1; loadNow(); };
  // q: the queue this track belongs to (default: the reciter's surahs); isFav: q is the favorites list
  var playTrack = function (r, m, s, t, q, isFav) {
    var wasErr = !!err;
    now = { r: r, m: m, s: s, fav: !!isFav,
      q: q || nums(m).map(function (n) { return { r: r, m: m, s: n }; }) };
    err = ''; pendingSeek = failAt = t || 0;
    tries = fails = 0; recon = false; wantPlay = true;
    if (wasErr) skipped = 0;
    st.focus.surahs = null; // Back to the surah grid lands on what's playing now
    loadNow();
    // Lock screen / notification / media keys show what is playing
    if (window.MediaMetadata && navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({
      title: tname(m, s), artist: r.n, album: m.n, artwork: PHONE ? [{ src: 'logo-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'logo-512.png', sizes: '512x512', type: 'image/png' }] : [] });
    saveNow(s, pendingSeek);
    if (st.screen === 'player') show('player', wasErr);
    else markSurahs();
  };
  // The track dir steps away from the current one in its queue (0 = itself), skipping ones that can't play (any: don't skip)
  var neighbor = function (dir, any) {
    var q = now.q, i = -1;
    for (var j = 0; j < q.length; j++) if (q[j].m === now.m && q[j].s === now.s) i = j;
    var k = pickNext(q.length, i, dir, function (j) { return any || canPlay(q[j].m, q[j].s); });
    return k < 0 ? null : q[k];
  };
  var isNow = function (t) { return t.m === now.m && t.s === now.s; };
  // What plays when this one ends. Offline with nothing downloaded: simply the next one, as soon as the network is back.
  var upNext = function () { var d = afterEnd(prefs.order); return neighbor(d) || neighbor(d, true); };
  // Near the end, make the next track ready, so there is no silent gap in which a phone with its screen off could stop us.
  // Downloaded: its blob URL. Streamed: a spare audio element loads the beginning, and the real one then finds it in the
  // browser's cache (a plain fetch() of it isn't reused: the server sends "Vary: accept-encoding"). Phone only: a TV may
  // have a single hardware player.
  var prepare = function () {
    var t = upNext(), k = tkey(t.m, t.s);
    if (k === nextKey) return;
    nextKey = k;
    if (isLocal(t.m, t.s)) { if (!blobs[k]) getBlob(t.m, t.s).catch(function () {}); return; }
    warm = warm || new Audio();
    warm.preload = 'auto';
    warm.src = urlOf(t.m, t.s);
  };
  var resume = function () {
    var sv = findSaved();
    if (!sv) return;
    st.reciter = sv.r; st.moshaf = sv.m; st.focus.surahs = null; st.pick = false; st.sel = {};
    if (!(now && now.r === sv.r && now.m === sv.m && now.s === sv.s)) playTrack(sv.r, sv.m, sv.s, sv.t);
    else if (isPaused()) toggle();
    history.pushState({ screen: 'surahs' }, ''); // so Back from the player lands on this reciter's surahs
    go('player');
  };
  var toggle = function () {
    if (!now) return resume();
    if (err) return playTrack(now.r, now.m, now.s, pendingSeek || audio.currentTime, now.q, now.fav);
    if (!isPaused()) return pause();
    if (audio.error) { wantPlay = true; reload(); } else play(); // the connection broke while paused: start it again
  };
  var step = function (d) {
    if (!now) return;
    var t = neighbor(d) || neighbor(d, true);
    if (t) playTrack(t.r, t.m, t.s, 0, now.q, now.fav);
  };
  var seek = function (d) {
    if (!now || !isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration - 1, audio.currentTime + d));
  };
  var fail = function (msg) {
    if (!now || err) return;
    err = msg;
    pendingSeek = pos();
    halt();
    audio.pause();
    session();
    if (st.screen === 'player') show('player', true);
    else { history.pushState({ screen: 'player' }, ''); show('player', true); }
  };
  var skip = function () { // this file is missing or broken: go on with the next one, unless they all seem to be
    var t = neighbor(afterEnd(prefs.order) || 1);
    if (++skipped > 2 || !t || isNow(t)) return fail('تعذّر تشغيل التلاوة الآن — حاول بعد قليل أو اختر سورة أخرى');
    playTrack(t.r, t.m, t.s, 0, now.q, now.fav);
  };
  // An error (its MediaError code) or a stall (0) while the user wants sound: say so calmly and try again from the same place
  var trouble = function (code) {
    if (!now || !wantPlay || err || retryTimer) return;
    var t = now, local = isLocal(t.m, t.s), timer;
    failAt = pos(); recon = true; tries++;
    if (code && (navigator.onLine || local)) fails++;
    var act = afterFail(code, fails, t.played, offline() ? local : t.reached);
    if (act === 'skip') return skip();
    t.reached = false;
    timer = retryTimer = setTimeout(reload, backoff(tries));
    // The server answers, even with "404": the connection is fine, so one more try right away, and if that fails too, skip.
    // A server in trouble (5xx, 429) is not an answer: keep retrying this track.
    if (act === 'probe' && window.fetch) fetch(urlOf(t.m, t.s), { method: 'HEAD', cache: 'no-store' }).then(function (res) {
      if (retryTimer === timer && res.status < 500 && res.status !== 429) { t.reached = true; reload(); }
    }, function () {});
    session();
    updatePlayer();
  };
  // Silence for a while without any data arriving: reload (data that still trickles in pushes this back)
  var watch = function () {
    clearTimeout(waitTimer);
    waitTimer = setTimeout(function () { if (!audio.paused && audio.readyState < 3) trouble(0); }, 15000 + 5000 * Math.min(tries, 3));
  };
  // The network is back, or the screen is on again: don't wait for a timer
  var nudge = function () {
    if (now && wantPlay && (retryTimer || audio.readyState < 3)) { tries = 0; reload(); }
  };
  window.addEventListener('online', nudge);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) nudge(); });
  // Tell the phone what to show on its lock screen: playing (also between tracks and while reconnecting) or paused, and where
  var session = function () {
    var ms = navigator.mediaSession, d = audio.duration;
    if (!ms) return;
    ms.playbackState = wantPlay ? 'playing' : 'paused';
    if (loaded && ms.setPositionState && isFinite(d) && d > 0) ms.setPositionState({ duration: d, position: Math.min(audio.currentTime, d) });
  };

  audio.addEventListener('loadedmetadata', function () {
    loaded = now.played = true;
    // Resuming at the very end starts over, except when reconnecting: then finish the last second and go on
    if (pendingSeek > 0 && (tries || pendingSeek < audio.duration - 2)) audio.currentTime = Math.min(pendingSeek, audio.duration - 0.5);
    pendingSeek = 0;
    updatePlayer();
  });
  audio.addEventListener('timeupdate', function () {
    if (loaded && Date.now() - lastSave > 5000) { lastSave = Date.now(); saveNow(); }
    // It really plays again (just after a reload, what was already in the browser's cache can sound for a moment)
    if (loaded && audio.currentTime > failAt + 1) recon = false;
    if (loaded && audio.currentTime > failAt + 3) tries = fails = skipped = 0;
    if (loaded && PHONE && wantPlay && prefs.order !== 'stop' && audio.duration - audio.currentTime < 60) prepare();
    updatePlayer();
  });
  audio.addEventListener('ended', function () { // podcast-style: carry on in the chosen order
    if (prefs.order === 'stop') { halt(); session(); updatePlayer(); return; } // asked to end with this surah: play starts it again
    var t = upNext();
    skipped = 0;
    playTrack(t.r, t.m, t.s, 0, now.q, now.fav);
  });
  audio.addEventListener('error', function () { trouble(audio.error ? audio.error.code : 4); });
  audio.addEventListener('waiting', function () { if (wantPlay) watch(); updatePlayer(); });
  audio.addEventListener('progress', function () { if (wantPlay && audio.readyState < 3) watch(); });
  audio.addEventListener('seeked', function () { failAt = audio.currentTime; session(); });
  ['playing', 'pause', 'play', 'canplay'].forEach(function (ev) {
    audio.addEventListener(ev, function () {
      if (ev !== 'play') clearTimeout(waitTimer);
      if (ev === 'playing' && !audio.error) { clearTimeout(retryTimer); retryTimer = null; } // it recovered by itself: no reload
      if (ev === 'play' && !audio.paused) wantPlay = true; // the phone resumed it after a call
      if (ev === 'playing' && warm && !nextKey) { warm.removeAttribute('src'); warm.load(); warm = null; } // it did its job
      if (ev === 'pause' && audio.paused && !audio.ended && !audio.error) halt(); // whoever paused it: stay paused
      if (ev === 'pause' && now && !err) saveNow();
      session(); updatePlayer(); updateNp();
    });
  });

  // Surah cards (playing / downloaded / downloading / offline) and the reciter's action buttons, updated in place
  // The chosen surahs of list m, split by what can be done with them: dl = not on the device yet, del = downloaded or downloading
  var picked = function (m) {
    var out = { dl: [], del: [] };
    nums(m).forEach(function (n) { if (st.sel[n]) (isLocal(m, n) || ING[tkey(m, n)] !== undefined ? out.del : out.dl).push(n); });
    return out;
  };
  var endPick = function () { st.pick = false; st.sel = {}; st.confirmDel = false; markSurahs(); };
  var markSurahs = function () {
    var m = st.moshaf;
    if (m && st.screen === 'surahs') {
      [].forEach.call(document.querySelectorAll('.sura'), function (x) {
        var n = +x.getAttribute('data-n'), p = ING[tkey(m, n)];
        x.classList.toggle('playing', !!now && now.m === m && n === now.s);
        if (!APP) return;
        x.classList.toggle('dl', isLocal(m, n));
        x.classList.toggle('ing', p !== undefined);
        x.classList.toggle('off', !canPlay(m, n));
        put(x.querySelector('.badge'), p !== undefined ? (p ? p + '%' : '…') : isLocal(m, n) ? '✓' : '');
        x.classList.toggle('sel', st.pick && !!st.sel[n]);
        x.setAttribute('aria-pressed', st.pick && !!st.sel[n]);
      });
      var on = fav.r.indexOf(st.reciter.i) >= 0, pk = st.pick && picked(m), cnt = function (k) { return k ? '<span class="ltr">' + k + '</span>' : ''; };
      put($('afav'), pk ? icon('close') + label('إلغاء') : heart(on) + label(on ? 'في المفضلة' : 'أضف للمفضلة'));
      if (APP && pk) {
        put($('adl'), icon('down') + label('تنزيل') + cnt(pk.dl.length));
        put($('apick'), icon('trash') + label(st.confirmDel ? 'اضغط مجدداً للحذف' : 'حذف') + cnt(pk.del.length));
        put($('dlnote'), esc(pk.dl.length + pk.del.length ? '' : '· اضغط على السور لتحديدها، ثم اضغط «تنزيل»'));
      } else if (APP) {
        var total = nums(m).length, d = dlCount(m), g = ingCount(m), frac = '<span class="ltr">' + d + '/' + total + '</span>';
        put($('adl'), g ? icon('stop') + label('إيقاف التنزيل') + frac : d < total ? icon('down') + label('تنزيل الكل') + (d ? frac : '')
          : icon('trash') + label(st.confirmDel ? 'اضغط مجدداً للحذف' : 'حذف التنزيلات'));
        put($('apick'), icon('pick') + label('اختر للتنزيل'));
        put($('dlnote'), esc(dlNote ? '· ' + dlNote : offline() ? '· أنت غير متصل — المحمّلة فقط تعمل' : ''));
      }
      if (APP && $('apick')) { // while choosing: mark the row, and fade a button that has nothing to act on
        $('apick').parentNode.classList.toggle('picking', !!pk);
        $('scroll').classList.toggle('picking', !!pk);
        $('adl').classList.toggle('dim', !!pk && !pk.dl.length);
        $('apick').classList.toggle('dim', !!pk && !pk.del.length);
      }
    }
    updateNp();
  };
  var updateNp = function () {
    var np = $('np');
    if (!np) return;
    // Now playing, with a small progress bar (click it to jump) on every screen but the player
    put(np, now && st.screen !== 'player'
      ? (APP ? '<span class="npbtn" id="npbtn" role="button"></span>' : '') + // tap = play / pause
        '<div class="npm"><div class="npt" id="npt"></div>' +
        '<div class="npb"><span class="ltr" id="ncur"></span><div class="seekbar mini"><div class="fill" id="nfill"></div>' +
        '<div class="tip ltr"></div></div><span class="ltr" id="ndur"></span></div></div>' : '');
    if (!$('npt')) return;
    put($('npt'), (APP ? '' : '<span class="ico ' + (isPaused() ? 'pause' : 'play') + '"></span>') +
      esc(tname(now.m, now.s)) + ' · ' + esc(now.r.n));
    put($('npbtn'), icon(isPaused() ? 'play' : 'pause'));
    describe($('npbtn'), isPaused() ? 'تشغيل' : 'إيقاف مؤقت');
    updateMini();
  };
  var dragF = null; // 0..1 while a seek bar is being dragged
  var curT = function () { return dragF === null ? pos() : dragF * audio.duration; };
  var pct = function () { var d = audio.duration; return isFinite(d) && d > 0 ? Math.min(100, curT() / d * 100) : 0; };
  var updateMini = function () {
    var f = $('nfill');
    if (!f || !now) return;
    f.style.width = pct() + '%';
    put($('ncur'), fmtTime(curT()));
    put($('ndur'), isFinite(audio.duration) ? fmtTime(audio.duration) : '--:--');
  };
  // Seek bars run right to left (RTL): the start is at the right edge
  var fracAt = function (bar, x) { var r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (r.right - x) / r.width)); };
  var updatePlayer = function () {
    updateNp();
    if (st.screen !== 'player' || !now) return;
    var d = audio.duration, c = curT();
    $('pfill').style.width = pct() + '%';
    $('pknob').style.right = pct() + '%';
    put($('pcur'), fmtTime(c));
    put($('pdur'), isFinite(d) ? fmtTime(d) : '--:--');
    var stat = $('pstat');
    stat.className = 'status' + (err ? ' err' : '');
    put(stat, err ? esc(err)
      : recon ? (offline() ? 'بانتظار عودة الإنترنت…' : 'جارٍ إعادة الاتصال…')
      : audio.ended ? 'انتهت السورة'
      : isPaused() ? '<span class="ico pause"></span>متوقف مؤقتاً'
      : audio.readyState < 3 ? 'جارٍ التحميل…'
      : '<span class="ico play"></span>جارٍ التشغيل');
    var on = fav.t.indexOf(tkey(now.m, now.s)) >= 0;
    var b = function (act) { return document.querySelector('.btn[data-act="' + act + '"]'); }; // not there in the error state
    put(b('toggle'), icon(isPaused() ? 'play' : 'pause'));
    describe(b('toggle'), isPaused() ? 'تشغيل' : 'إيقاف مؤقت');
    put(b('favt'), heart(on) + label('مفضّلة'));
    describe(b('favt'), on ? 'إزالة السورة من المفضلة' : 'إضافة السورة إلى المفضلة');
    put(b('order'), icon(prefs.order) + label(ORDER_NAMES[prefs.order]));
    describe(b('order'), 'ترتيب التشغيل: ' + ORDER_NAMES[prefs.order]);
    var n = upNext();
    put($('pnext'), esc(prefs.order === 'stop' ? 'ستتوقف التلاوة عند نهاية هذه السورة' : isNow(n) ? 'ستُعاد هذه السورة عند انتهائها'
      : 'التالية: ' + tname(n.m, n.s) + (n.r !== now.r ? ' · ' + n.r.n : '')));
  };

  var replaceSec = function (name, html, back) {
    var j = secIndex(name), sec = ui.secs[j];
    if (!sec) return;
    sec.el.innerHTML = html;
    sec.items = sec.el.querySelectorAll('.f');
    if (ui.pos.s === j) setFocus({ s: secIndex(back), i: 0 }, true);
    var sc = $('scroll');
    if (sc) sc.scrollTop = 0;
  };
  $('app').addEventListener('input', function (e) {
    if (e.target.id === 'q') {
      st.q = e.target.value; st.listPos = null;
      var L0 = homeList();
      replaceSec('list', L0.rows.join(''), 'search');
      $('lhead').innerHTML = L0.title + '<span class="cnt">' + L0.rows.length + '</span>';
      $('empty').textContent = L0.empty || '';
      $('empty').hidden = !!L0.rows.length;
    } else if (e.target.id === 'sq') {
      st.sq = e.target.value;
      var cards = surahCards(st.moshaf);
      replaceSec('surahs', cards, 'ssearch');
      $('sempty').hidden = !!cards;
      markSurahs();
    }
  });

  // ----- Remote control / keyboard -----
  var DIRS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 33: 'pageup', 34: 'pagedown' };
  document.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (e.metaKey || e.ctrlKey) return; // Mac menu shortcuts
    if (e.target && e.target.tagName === 'INPUT') { // typing in a search box: keys type; Enter/Back close the keyboard
      if (k === 13 || k === 27 || k === 461) { e.preventDefault(); e.target.blur(); }
      else if (k === 38 || k === 40) { e.preventDefault(); e.target.blur(); nav(k === 40 ? 'down' : 'up'); }
      return;
    }
    if (k === 13 && e.target && e.target.tagName === 'A') return; // a link reached with Tab: the browser opens it
    if (DIRS[k]) { e.preventDefault(); return nav(DIRS[k]); }
    if (k === 13) { e.preventDefault(); return okFrom('key') && activate(); }
    if (k === 461 || k === 8 || k === 27) { if (st.screen !== 'home') e.preventDefault(); return back(); }
    if (k === 32 && APP) { e.preventDefault(); return toggle(); }
    if (k === 415) { if (now && isPaused()) toggle(); else if (!now) resume(); return; }
    if (k === 19) return pause();
    if (k === 179) return toggle();
    if (k === 413) return pause();
    if (k === 417) return seek(30);
    if (k === 412) return seek(-30);
    var dg = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
    if (dg >= 0 && st.screen === 'surahs') {
      digits = (digits + dg).slice(-3);
      $('digits').textContent = digits;
      $('digits').className = 'digits on';
      clearTimeout(digitTimer);
      digitTimer = setTimeout(function () {
        if (st.sq && $('sq') && nums(st.moshaf).indexOf(+digits) >= 0) { // the list shows search results: show all of it first
          $('sq').value = st.sq = '';
          replaceSec('surahs', surahCards(st.moshaf), 'ssearch');
          $('sempty').hidden = true;
          markSurahs();
        }
        var s = secIndex('surahs'), idx = nums(st.moshaf).indexOf(+digits);
        if (idx >= 0) setFocus({ s: s, i: idx });
        var d = $('digits');
        if (d) { d.textContent = idx >= 0 ? digits : 'غير متوفرة'; setTimeout(function () { d.className = 'digits'; }, idx >= 0 ? 300 : 1200); }
        digits = '';
      }, 1200);
    }
  });

  // ----- Magic Remote pointer / mouse: hover moves the focus, click = OK, wheel = Up/Down on the TV -----
  // Delegated on #app because every screen is re-rendered with innerHTML.
  var lastOk = null, lastXY = '', cursorOn = true, wheelAt = 0;
  var okFrom = function (src) { var r = okGate(lastOk, src, Date.now()); lastOk = r.last; return r.act; };
  var app = $('app');
  document.addEventListener('cursorStateChange', function (e) { cursorOn = !(e.detail && e.detail.visibility === false); });
  // After Back/page change the TV pointer rests on the new page: ignore hand jitter so the
  // remembered focus stays, until the pointer really moves (40px). A Mac mouse doesn't jitter.
  var hoverRoot = null, hoverAt = null;
  var showTip = function (sb, x) { // time at the pointer, shown above the bar
    var tip = sb.querySelector('.tip'), f = fracAt(sb, x), d = audio.duration;
    if (!tip) return;
    tip.style.right = f * 100 + '%';
    tip.textContent = now && isFinite(d) ? fmtTime(f * d) : '';
  };
  // Drag a seek bar (finger or mouse): the bar and the time follow live, the jump happens on release
  var dragBar = null;
  app.addEventListener('pointerdown', function (e) {
    var sb = e.target.closest('.seekbar');
    if (!sb || !now || !isFinite(audio.duration) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault(); // no text selection / page scroll while dragging
    dragBar = sb;
    try { sb.setPointerCapture(e.pointerId); } catch (x) {}
    sb.classList.add('drag');
    dragTo(e.clientX);
  });
  var dragTo = function (x) { dragF = fracAt(dragBar, x); showTip(dragBar, x); updatePlayer(); };
  var dragEnd = function (e) {
    if (!dragBar) return;
    if (e.type === 'pointerup') dragTo(e.clientX);
    var f = dragF;
    dragBar.classList.remove('drag');
    dragBar = null; dragF = null;
    if (e.type === 'pointerup' && now && isFinite(audio.duration)) audio.currentTime = Math.min(f * audio.duration, audio.duration - 0.5);
    updatePlayer();
  };
  app.addEventListener('pointermove', function (e) { if (dragBar) dragTo(e.clientX); });
  // A long press on a surah (finger or mouse, where there are downloads) starts choosing, with that surah chosen.
  // The click that follows the release is swallowed, so it neither plays nor un-chooses it.
  var LONG = 500, lp = null, lpSkip = false; // lpSkip: the next click is that release
  var lpEnd = function () { if (lp) { clearTimeout(lp.t); lp = null; } };
  app.addEventListener('pointerdown', function (e) {
    var su = APP && st.screen === 'surahs' && !st.moshaf.yt && e.target.closest('.sura');
    lpEnd();
    lpSkip = false; // a new press: its click is its own
    if (!su || (e.pointerType === 'mouse' && e.button !== 0)) return;
    lp = { x: e.clientX, y: e.clientY, t: setTimeout(function () {
      lp = null; lpSkip = true;
      var n = +su.getAttribute('data-n');
      if (!st.pick) { st.pick = true; st.sel = {}; }
      if (st.sel[n]) delete st.sel[n]; else st.sel[n] = 1; // while already choosing, a long press is like a short one
      if (navigator.vibrate) navigator.vibrate(25);
      markSurahs();
    }, LONG) };
  });
  app.addEventListener('pointermove', function (e) { if (lp && Math.abs(e.clientX - lp.x) + Math.abs(e.clientY - lp.y) > 12) lpEnd(); }); // scrolling, not pressing
  document.addEventListener('pointerup', lpEnd);
  document.addEventListener('pointercancel', lpEnd);
  app.addEventListener('contextmenu', function (e) { if (APP && e.target.closest('.sura')) e.preventDefault(); }); // no browser menu on a long press
  document.addEventListener('pointerup', dragEnd); // on document: the bar may be gone by the time the finger lifts
  document.addEventListener('pointercancel', dragEnd);
  app.addEventListener('mousemove', function (e) {
    var xy = e.clientX + ',' + e.clientY;
    if (xy === lastXY || !cursorOn) return; // Chromium re-sends the old position after a scroll: not a real move
    lastXY = xy;
    var sb = e.target.closest('.seekbar');
    if (sb) showTip(sb, e.clientX);
    if (!APP && app.firstElementChild !== hoverRoot) { hoverRoot = app.firstElementChild; hoverAt = [e.clientX, e.clientY]; return; }
    if (hoverAt) { if (Math.abs(e.clientX - hoverAt[0]) + Math.abs(e.clientY - hoverAt[1]) < 40) return; hoverAt = null; }
    var p = posOf(ui.secs, e.target.closest('.f'));
    if (p && (p.s !== ui.pos.s || p.i !== ui.pos.i)) setFocus(p, true);
  });
  app.addEventListener('click', function (e) {
    if (e.target.closest('a')) return; // a link: the browser opens it
    if (e.target.closest('.hback') || e.target.className === 'sheet') return back(); // or outside the install sheet
    var sb = e.target.closest('.seekbar');
    if (sb) { // jump to the clicked point (pointer events already did it where they exist)
      if (!window.PointerEvent && now && isFinite(audio.duration)) { audio.currentTime = fracAt(sb, e.clientX) * audio.duration; updatePlayer(); }
      return;
    }
    if (APP && e.target.closest('.npbtn')) return toggle();
    if (APP && now && st.screen !== 'player' && e.target.closest('#np')) return go('player');
    if (lpSkip) { lpSkip = false; return; } // the release of a long press
    var p = posOf(ui.secs, e.target.closest('.f'));
    if (!p || !okFrom('click')) return;
    setFocus(p, true);
    activate();
  });
  if (!APP) document.addEventListener('wheel', function (e) { // the Mac scrolls the lists natively
    var t = Date.now();
    if (!e.deltaY || t - wheelAt < 120) return;
    wheelAt = t;
    nav(e.deltaY > 0 ? 'down' : 'up');
  }, { passive: true });
  if (APP) { window.addEventListener('online', markSurahs); window.addEventListener('offline', markSurahs); }

  // Controls in the phone's notification bar and lock screen, and the Mac's media keys
  if (navigator.mediaSession) [['play', function () { if (isPaused()) toggle(); }], ['pause', pause],
    ['previoustrack', function () { step(-1); }], ['nexttrack', function () { step(1); }],
    ['seekbackward', function () { seek(-30); }], ['seekforward', function () { seek(30); }],
    ['seekto', function (d) { if (isFinite(audio.duration)) audio.currentTime = Math.min(d.seekTime, audio.duration - 0.5); }]].forEach(function (a) {
    try { navigator.mediaSession.setActionHandler(a[0], a[1]); } catch (e) {} // not every action exists everywhere
  });

  var start = function () {
    history.replaceState({ screen: 'home' }, '');
    st.screen = null;
    show('home');
  };
  if (APP) native({ cmd: 'list' }).then(function (r) { // { moshafId: [surah, …] } already on disk
    for (var k in r) { DL[k] = {}; r[k].forEach(function (s) { DL[k][s] = 1; }); }
    start();
  }, start);
  else start();
}
