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

// What plays when a surah ends: ascending = the next one, descending = the previous one, repeat = the same one.
var ORDERS = ['asc', 'desc', 'repeat'];
function afterEnd(order) { return order === 'desc' ? -1 : order === 'repeat' ? 0 : 1; }

// Index of the next playable item after i in direction dir (1 or -1; 0 = i itself), or -1 if none.
// ok(j) says whether item j can play (offline on the Mac: only downloaded surahs).
function pickNext(len, i, dir, ok) {
  if (!dir) return i >= 0 && i < len && ok(i) ? i : -1;
  for (var j = i + dir; j >= 0 && j < len; j += dir) if (ok(j)) return j;
  return -1;
}

// Search: compare Arabic loosely — no diacritics or tatweel, أ/إ/آ = ا, ة = ه, ى = ي, no spaces, ٠-٩ = 0-9.
function norm(t) {
  return String(t).replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, function (c) { return c.charCodeAt(0) - 0x660; }).replace(/\s+/g, '').toLowerCase();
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

if (typeof module !== 'undefined') {
  module.exports = { parseList: parseList, audioUrl: audioUrl, afterEnd: afterEnd, pickNext: pickNext, toggleIn: toggleIn, norm: norm, matchList: matchList,
    fmtTime: fmtTime, move: move, letterChips: letterChips, chipFor: chipFor,
    okGate: okGate, posOf: posOf, screenSaverReply: screenSaverReply };
} else {
  // ---------- Browser / TV / Mac ----------
  keepScreenOn('com.hasasneh.quran');
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var audio = $('audio');
  // The Mac app (quran-mac) adds a native bridge for downloads; without it this is the TV app, unchanged.
  // Three homes for one page: the LG TV (remote, no downloads), the Mac app (native bridge for downloads), and the
  // phone web app (index.html sets QURAN_PHONE; downloads go to the browser's Cache Storage). APP = Mac or phone.
  var MACAPP = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.quran);
  var PHONE = !!window.QURAN_PHONE;
  var APP = MACAPP || PHONE;
  if (APP) document.documentElement.className = 'mac' + (PHONE ? ' phone' : '');
  var load = function (k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  var store = function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  var KEY = 'quran-last';

  var prefs = load('quran-prefs') || {};
  if (ORDERS.indexOf(prefs.order) < 0) prefs.order = 'asc';
  var ORDER_NAMES = { asc: 'الترتيب: تصاعدي', desc: 'الترتيب: تنازلي', repeat: 'تكرار السورة' };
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
  var AUDIO = 'quran-audio', pq = [], prun = {}, blobUrl = null;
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
  var st = { screen: 'home', reciter: null, moshaf: null, focus: {}, filter: '*', pick: false };
  // Filter panel: popular, favorites, (downloads), all, then one entry per first letter
  var HEART = '<span class="heart">♥</span> ';
  var FILTERS = [{ k: '*', t: '<span class="star">★</span> المشهورون' }, { k: 'fr', t: HEART + 'القرّاء المفضلون' },
    { k: 'ft', t: HEART + 'السور المفضلة' }].concat(APP ? [{ k: 'dl', t: '<span class="dli">↓</span> المحمّلة' }] : [], [{ k: 'all', t: 'الكل' }]);
  var TITLES = { all: 'كل القرّاء', '*': 'القرّاء المشهورون', fr: 'القرّاء المفضلون', ft: 'السور المفضلة', dl: 'التلاوات المحمّلة' };
  var EMPTY = { fr: 'لم تُضف أي قارئ بعد — افتح صفحة القارئ واختر «أضف للمفضلة»',
    ft: 'لم تُضف أي سورة بعد — اختر «مفضّلة» أثناء الاستماع إلى السورة',
    dl: 'لا توجد تلاوات محمّلة بعد — افتح صفحة القارئ واختر «تنزيل الكل» أو «اختيار سور»' };
  var LETTERS = CHIPS.filter(function (c) { return c.k !== '*'; }).map(function (c) { return c.k; });
  var inFilter = function (r, k) {
    return k === 'all' || (k === '*' ? r.p : k === 'fr' ? fav.r.indexOf(r.i) >= 0
      : k === 'dl' ? r.m.some(function (m) { return dlCount(m) > 0; }) : k === 'ft' ? false : r.k === k);
  };
  var countIn = function (k) { return k === 'ft' ? favTracks().length : RECITERS.filter(function (r) { return inFilter(r, k); }).length; };
  var now = null;          // loaded track: { r, m, s, q: queue of { r, m, s }, fav: queue is the favorites }
  var err = '', done = false, pendingSeek = 0, lastSave = 0, waitTimer = null;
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
    if (now) store(KEY, { r: now.r.i, m: now.m.i, s: s || now.s, t: Math.floor(t === undefined ? audio.currentTime : t) });
  };
  var suraName = function (n) { return 'سورة ' + SUWAR[n - 1]; };
  // A list is either surahs (m.l, '1-114') or named clips (m.x = [[title, mp3 url or YouTube id], …], m.yt = YouTube)
  var nums = function (m) { return m.x ? m.x.map(function (x, j) { return j + 1; }) : parseList(m.l); };
  var tname = function (m, n) { return m.x ? m.x[n - 1][0] : suraName(n); };
  // YouTube clips play in YouTube's own player: a window on the Mac, the YouTube app on the TV
  var openYT = function (id) {
    audio.pause();
    if (PHONE) return window.open('https://www.youtube.com/watch?v=' + id);
    if (APP) return native({ cmd: 'youtube', id: id });
    if (typeof PalmServiceBridge !== 'undefined') new PalmServiceBridge().call('luna://com.webos.applicationManager/launch',
      JSON.stringify({ id: 'youtube.leanback.v4', params: { contentTarget: 'https://www.youtube.com/tv?v=' + id } }));
  };
  var tilawat = function (n) { return n === 1 ? 'تلاوة واحدة' : n === 2 ? 'تلاوتان' : n <= 10 ? n + ' تلاوات' : n + ' تلاوة'; };

  // ----- Screens: each section is .sec[data-cols] holding focusable .f items -----
  var header = function (title) {
    var back = APP && st.screen !== 'home' ? '<span class="hback" title="رجوع">→</span>' : '';
    return '<header><div class="ht">' + back + '<h1>' + esc(title) + '</h1></div><div class="np" id="np"></div></header>';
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
    if (q) RECITERS.forEach(function (r, i) { if (norm(r.n).indexOf(q) >= 0) rows.push(rrow(r, i)); });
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
      '<div class="sec acts" data-cols="' + nacts + '" data-name="acts"><div class="f abtn" data-act="favr" id="afav"></div>' +
      (dlable ? '<div class="f abtn" data-act="dlall" id="adl"></div><div class="f abtn" data-act="pick" id="apick"></div>' : '') +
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
    var btn = function (act, label) { return '<div class="f btn" data-act="' + act + '">' + label + '</div>'; };
    h += err
      ? '<div class="sec ctrls" data-cols="2" data-name="ctrls">' + btn('retry', 'إعادة المحاولة') + btn('next', 'السورة التالية') + '</div>'
      : '<div class="sec ctrls" data-cols="7" data-name="ctrls">' + btn('favt', '<span id="pfav"></span>') +
        btn('prev', 'السابقة') + btn('back30', '− ٣٠ ث') + btn('toggle', '<span id="tgl"></span>') + btn('fwd30', '+ ٣٠ ث') +
        btn('next', 'التالية') + btn('order', '<span id="pord"></span>') + '</div>';
    h += '<div class="nextup" id="pnext"></div></div>';
    h += footer(APP ? '<b>مسافة</b> للتشغيل والإيقاف · <b>Esc</b> لاختيار سورة أخرى'
      : 'أزرار التشغيل والإيقاف والتقديم في الريموت تعمل هنا · <b>رجوع</b> لاختيار سورة أخرى');
    return { html: h, focus: { n: 'ctrls', i: err ? 0 : 3 } };
  };

  var show = function (screen, fresh) {
    var cur = ui.secs[ui.pos.s];
    if (st.screen && cur) st.focus[st.screen] = { n: cur.name, i: ui.pos.i }; // by section name: sections can come and go
    st.screen = screen;
    dragF = null; dragBar = null; // a new screen ends any drag
    var out = screen === 'surahs' && st.reciter ? renderSurahs() : screen === 'player' ? renderPlayer() : renderHome();
    $('app').innerHTML = out.html;
    $('app').className = 'scr-' + screen;
    ui.secs = [].slice.call(document.querySelectorAll('.sec')).map(function (el) {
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
    if (st.screen === 'home') {
      var nm = cur.name, L = secIndex('list'), R = secIndex('resume');
      var toList = function (p) { return ui.secs[L].items.length ? setFocus(p) : setFocus(railPos()); };
      var np = move(ui.secs.map(function (x) { return { len: x.items.length, cols: x.cols }; }), ui.pos, dir, 4);
      var stuck = np.s === ui.pos.s && np.i === ui.pos.i;
      var S = secIndex('search');
      if ((nm === 'fmain' || nm === 'fletters') && dir === 'left' && stuck) return setFocus(ui.secs[L].items.length ? st.listPos || { s: L, i: 0 } : { s: S, i: 0 });
      if (nm === 'search') {
        if (dir === 'up') { if (R >= 0) setFocus({ s: R, i: 0 }); return; }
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
      if (nm === 'resume' && dir === 'down') return setFocus({ s: S, i: 0 });
    }
    setFocus(move(ui.secs.map(function (s) { return { len: s.items.length, cols: s.cols }; }), ui.pos, dir, 4));
  };

  var activate = function () {
    var el = focused();
    if (!el) return;
    var act = el.getAttribute('data-act'), i = +el.getAttribute('data-i'), m = st.moshaf;
    if (act === 'resume') return resume();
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
      st.reciter = r; st.pick = false;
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
      st.moshaf = st.reciter.m[i];
      st.focus.surahs = { n: 'moshaf', i: i };
      st.screen = null; // re-render in place, keeping focus on the chip
      return show('surahs');
    }
    if (act === 'favr') { fav.r = toggleIn(fav.r, st.reciter.i); saveFav(); return markSurahs(); }
    if (act === 'pick') { st.pick = !st.pick; return markSurahs(); }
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
      if (st.pick) { // selection mode: download it, stop its download, or delete it
        if (ING[tkey(m, n)] !== undefined) cancelDl(m, n); else if (isLocal(m, n)) removeDl(m, [n]); else download(m, [n]);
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
  // q: the queue this track belongs to (default: the reciter's surahs); isFav: q is the favorites list
  var playTrack = function (r, m, s, t, q, isFav) {
    var wasErr = !!err;
    now = { r: r, m: m, s: s, fav: !!isFav,
      q: q || nums(m).map(function (n) { return { r: r, m: m, s: n }; }) };
    err = ''; done = false; pendingSeek = t || 0;
    st.focus.surahs = null; // Back to the surah grid lands on what's playing now
    var go2 = function (src) {
      audio.src = src;
      audio.load();
      var p = audio.play();
      if (p && p.catch) p.catch(function () {});
    };
    if (PHONE && isLocal(m, s)) { // a downloaded file: play it from Cache Storage
      caches.open(AUDIO).then(function (c) { return c.match(akey(m.i, s)); }).then(function (res) { return res.blob(); }).then(function (b) {
        if (!now || now.m !== m || now.s !== s) return; // another track was chosen meanwhile
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        go2(blobUrl = URL.createObjectURL(b));
      }).catch(function () { go2(audioUrl(m.s, s)); });
    } else go2(MACAPP && isLocal(m, s) ? '../audio/' + m.i + '/' + pad3(s) + '.mp3' : m.x ? m.x[s - 1][1] : audioUrl(m.s, s));
    // Lock screen / notification / media keys show what is playing
    if (window.MediaMetadata && navigator.mediaSession) navigator.mediaSession.metadata = new MediaMetadata({
      title: tname(m, s), artist: r.n, album: m.n, artwork: PHONE ? [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] : [] });
    saveNow(s, pendingSeek);
    if (st.screen === 'player') show('player', wasErr);
    else markSurahs();
  };
  // The track dir steps away from the current one in its queue (0 = itself), skipping ones that can't play
  var neighbor = function (dir) {
    var q = now.q, i = -1;
    for (var j = 0; j < q.length; j++) if (q[j].m === now.m && q[j].s === now.s) i = j;
    var k = pickNext(q.length, i, dir, function (j) { return canPlay(q[j].m, q[j].s); });
    return k < 0 ? null : q[k];
  };
  var resume = function () {
    var sv = findSaved();
    if (!sv) return;
    st.reciter = sv.r; st.moshaf = sv.m; st.focus.surahs = null; st.pick = false;
    if (!(now && now.r === sv.r && now.m === sv.m && now.s === sv.s)) playTrack(sv.r, sv.m, sv.s, sv.t);
    else if (audio.paused) toggle();
    history.pushState({ screen: 'surahs' }, ''); // so Back from the player lands on this reciter's surahs
    go('player');
  };
  var toggle = function () {
    if (!now) return resume();
    if (err) return playTrack(now.r, now.m, now.s, pendingSeek || audio.currentTime, now.q, now.fav);
    if (audio.paused) { var p = audio.play(); if (p && p.catch) p.catch(function () {}); } else audio.pause();
  };
  var step = function (d) {
    if (!now) return;
    var t = neighbor(d);
    if (t) playTrack(t.r, t.m, t.s, 0, now.q, now.fav);
    else if (d < 0) audio.currentTime = 0;
  };
  var seek = function (d) {
    if (!now || !isFinite(audio.duration)) return;
    audio.currentTime = Math.max(0, Math.min(audio.duration - 1, audio.currentTime + d));
  };
  var fail = function (msg) {
    if (!now || err) return;
    err = msg;
    pendingSeek = audio.currentTime || pendingSeek;
    audio.pause();
    if (st.screen === 'player') show('player', true);
    else { history.pushState({ screen: 'player' }, ''); show('player', true); }
  };

  audio.addEventListener('loadedmetadata', function () {
    if (pendingSeek > 0 && pendingSeek < audio.duration - 2) audio.currentTime = pendingSeek;
    pendingSeek = 0;
    updatePlayer();
  });
  audio.addEventListener('timeupdate', function () {
    if (Date.now() - lastSave > 5000 && !pendingSeek) { lastSave = Date.now(); saveNow(); }
    updatePlayer();
  });
  audio.addEventListener('ended', function () {
    var t = neighbor(afterEnd(prefs.order)); // podcast-style: carry on in the chosen order
    if (t) return playTrack(t.r, t.m, t.s, 0, now.q, now.fav);
    done = true;
    if (!now.fav) saveNow(now.q[prefs.order === 'desc' ? now.q.length - 1 : 0].s, 0);
    updatePlayer(); updateNp();
  });
  audio.addEventListener('error', function () {
    fail(offline() && !isLocal(now.m, now.s) ? 'هذه السورة غير محمّلة على الجهاز وتحتاج إلى الإنترنت'
      : 'تعذّر تشغيل التلاوة — تحقّق من اتصال الإنترنت');
  });
  audio.addEventListener('waiting', function () {
    clearTimeout(waitTimer);
    waitTimer = setTimeout(function () {
      if (!audio.paused && audio.readyState < 3) fail('الاتصال بطيء أو منقطع — تعذّر تحميل التلاوة');
    }, 25000);
    updatePlayer();
  });
  ['playing', 'pause', 'play', 'canplay'].forEach(function (ev) {
    audio.addEventListener(ev, function () {
      if (ev !== 'play') clearTimeout(waitTimer);
      if (ev === 'pause' && now && !err) saveNow();
      updatePlayer(); updateNp();
    });
  });

  // Surah cards (playing / downloaded / downloading / offline) and the reciter's action buttons, updated in place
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
        x.querySelector('.badge').textContent = p !== undefined ? (p ? p + '%' : '…') : isLocal(m, n) ? '✓' : '';
      });
      var set = function (id, h) { var el = $(id); if (el) el.innerHTML = h; };
      var on = fav.r.indexOf(st.reciter.i) >= 0;
      set('afav', '<span class="heart' + (on ? '' : ' off') + '">' + (on ? '♥' : '♡') + '</span> ' + (on ? 'في المفضلة' : 'أضف للمفضلة'));
      if (APP) {
        var total = nums(m).length, d = dlCount(m), g = ingCount(m), frac = ' <span class="ltr">' + d + '/' + total + '</span>';
        set('adl', g ? 'إيقاف التنزيل ·' + frac : d < total ? '<span class="dli">↓</span> تنزيل الكل' + (d ? ' ·' + frac : '')
          : st.confirmDel ? 'اضغط مجدداً للحذف' : 'حذف التنزيلات');
        set('apick', st.pick ? '✓ تم' : 'اختيار سور');
        $('apick').classList.toggle('sel', st.pick);
        set('dlnote', esc(st.pick ? '· اضغط على سورة لتنزيلها، أو على سورة محمّلة لحذفها' : dlNote ? '· ' + dlNote : offline() ? '· أنت غير متصل — المحمّلة فقط تعمل' : ''));
      }
    }
    updateNp();
  };
  var updateNp = function () {
    var np = $('np');
    if (!np) return;
    // Now playing, with a small progress bar (click it to jump) on every screen but the player
    np.innerHTML = now && st.screen !== 'player'
      ? (APP ? '<span class="npbtn"><span class="ico ' + (audio.paused ? 'play' : 'pause') + '"></span></span>' : '') + // tap = play / pause
        '<div class="npm"><div class="npt">' + (APP ? '' : '<span class="ico ' + (audio.paused ? 'pause' : 'play') + '"></span>') +
        esc(tname(now.m, now.s)) + ' · ' + esc(now.r.n) +
        '</div><div class="npb"><span class="ltr" id="ncur"></span><div class="seekbar mini"><div class="fill" id="nfill"></div>' +
        '<div class="tip ltr"></div></div><span class="ltr" id="ndur"></span></div></div>' : '';
    updateMini();
  };
  var dragF = null; // 0..1 while a seek bar is being dragged
  var curT = function () { return dragF === null ? audio.currentTime : dragF * audio.duration; };
  var pct = function () { var d = audio.duration; return isFinite(d) && d > 0 ? Math.min(100, curT() / d * 100) : 0; };
  var updateMini = function () {
    var f = $('nfill');
    if (!f || !now) return;
    f.style.width = pct() + '%';
    $('ncur').textContent = fmtTime(curT());
    $('ndur').textContent = isFinite(audio.duration) ? fmtTime(audio.duration) : '--:--';
  };
  // Seek bars run right to left (RTL): the start is at the right edge
  var fracAt = function (bar, x) { var r = bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (r.right - x) / r.width)); };
  var updatePlayer = function () {
    updateMini();
    if (st.screen !== 'player' || !now) return;
    var d = audio.duration, c = curT();
    $('pfill').style.width = pct() + '%';
    $('pknob').style.right = pct() + '%';
    $('pcur').textContent = fmtTime(c);
    $('pdur').textContent = isFinite(d) ? fmtTime(d) : '--:--';
    var stat = $('pstat');
    stat.className = 'status' + (err ? ' err' : '');
    stat.innerHTML = err ? esc(err)
      : done ? 'اكتملت التلاوة — جزاكم الله خيراً'
      : audio.paused ? '<span class="ico pause"></span>متوقف مؤقتاً'
      : audio.readyState < 3 ? 'جارٍ التحميل…'
      : '<span class="ico play"></span>جارٍ التشغيل';
    var t = $('tgl');
    if (t) t.textContent = audio.paused ? 'تشغيل' : 'إيقاف مؤقت';
    var on = fav.t.indexOf(tkey(now.m, now.s)) >= 0, pf = $('pfav'), po = $('pord');
    if (pf) pf.innerHTML = '<span class="heart' + (on ? '' : ' off') + '">' + (on ? '♥' : '♡') + '</span> مفضّلة';
    if (po) po.textContent = ORDER_NAMES[prefs.order];
    var n = neighbor(afterEnd(prefs.order));
    $('pnext').textContent = prefs.order === 'repeat' ? 'ستُعاد هذه السورة عند انتهائها'
      : n ? 'التالية: ' + tname(n.m, n.s) + (n.r !== now.r ? ' · ' + n.r.n : '')
      : 'لا سورة بعدها في هذا الترتيب';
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
    if (DIRS[k]) { e.preventDefault(); return nav(DIRS[k]); }
    if (k === 13) { e.preventDefault(); return okFrom('key') && activate(); }
    if (k === 461 || k === 8 || k === 27) { if (st.screen !== 'home') e.preventDefault(); return back(); }
    if (k === 32 && APP) { e.preventDefault(); return toggle(); }
    if (k === 415) { if (now && audio.paused) toggle(); else if (!now) resume(); return; }
    if (k === 19) return audio.pause();
    if (k === 179) return toggle();
    if (k === 413) { audio.pause(); return; }
    if (k === 417) return seek(30);
    if (k === 412) return seek(-30);
    var dg = k >= 48 && k <= 57 ? k - 48 : k >= 96 && k <= 105 ? k - 96 : -1;
    if (dg >= 0 && st.screen === 'surahs') {
      digits = (digits + dg).slice(-3);
      $('digits').textContent = digits;
      $('digits').className = 'digits on';
      clearTimeout(digitTimer);
      digitTimer = setTimeout(function () {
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
    if (e.target.closest('.hback')) return back();
    var sb = e.target.closest('.seekbar');
    if (sb) { // jump to the clicked point (pointer events already did it where they exist)
      if (!window.PointerEvent && now && isFinite(audio.duration)) { audio.currentTime = fracAt(sb, e.clientX) * audio.duration; updatePlayer(); }
      return;
    }
    if (APP && e.target.closest('.npbtn')) return toggle();
    if (APP && now && st.screen !== 'player' && e.target.closest('#np')) return go('player');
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
  if (navigator.mediaSession) [['play', function () { if (audio.paused) toggle(); }], ['pause', function () { audio.pause(); }],
    ['previoustrack', function () { step(-1); }], ['nexttrack', function () { step(1); }],
    ['seekbackward', function () { seek(-30); }], ['seekforward', function () { seek(30); }],
    ['seekto', function (d) { if (isFinite(audio.duration)) audio.currentTime = d.seekTime; }]].forEach(function (a) {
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
