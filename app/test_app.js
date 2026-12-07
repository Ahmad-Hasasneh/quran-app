// Run: node test_app.js
var assert = require('assert');
var a = require('./app.js');

assert.deepStrictEqual(a.parseList('1-3,5,7-8'), [1, 2, 3, 5, 7, 8]);
assert.strictEqual(a.parseList('1-114').length, 114);
assert.strictEqual(a.audioUrl('https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/', 2),
  'https://cdn.mp3quran.net/audio/abdulbasit-abdulsamad/r3/002.mp3');
assert.strictEqual(a.audioUrl('https://x/basit', 114), 'https://x/basit/114.mp3');

// Play order: ascending / descending / repeat the same surah
assert.strictEqual(a.afterEnd('asc'), 1);
assert.strictEqual(a.afterEnd('desc'), -1);
assert.strictEqual(a.afterEnd('repeat'), 0);
assert.strictEqual(a.afterEnd(undefined), 1);       // unknown pref falls back to ascending

var yes = function () { return true; };
assert.strictEqual(a.pickNext(4, 1, 1, yes), 2);
assert.strictEqual(a.pickNext(4, 3, 1, yes), -1);   // end of the list
assert.strictEqual(a.pickNext(4, 1, -1, yes), 0);
assert.strictEqual(a.pickNext(4, 0, -1, yes), -1);  // start of the list (descending)
assert.strictEqual(a.pickNext(4, 2, 0, yes), 2);    // repeat
assert.strictEqual(a.pickNext(4, -1, 1, yes), 0);   // current track no longer in the list: start over
var only = function (ok) { return function (j) { return ok.indexOf(j) >= 0; }; }; // offline: downloaded ones only
assert.strictEqual(a.pickNext(6, 0, 1, only([3, 5])), 3);
assert.strictEqual(a.pickNext(6, 5, -1, only([0, 3])), 3);
assert.strictEqual(a.pickNext(6, 3, 1, only([0, 3])), -1);
assert.strictEqual(a.pickNext(6, 2, 0, only([3])), -1); // repeat, but this one isn't downloaded

// Favorites toggle
assert.deepStrictEqual(a.toggleIn([], 5), [5]);
assert.deepStrictEqual(a.toggleIn([4, 5, 6], 5), [4, 6]);
assert.deepStrictEqual(a.toggleIn(['1/2'], '1/3'), ['1/2', '1/3']);
var orig = [1, 2];
a.toggleIn(orig, 2);
assert.deepStrictEqual(orig, [1, 2]);               // returns a new list, leaves the old one alone

assert.strictEqual(a.fmtTime(65), '1:05');
assert.strictEqual(a.fmtTime(3725.9), '1:02:05');
assert.strictEqual(a.fmtTime(NaN), '0:00');

// sections: resume (1), letters (5), grid of 10 in 4 columns
var S = [{ len: 1, cols: 1 }, { len: 5, cols: 5 }, { len: 10, cols: 4 }];
var p = function (s, i) { return { s: s, i: i }; };
assert.deepStrictEqual(a.move(S, p(2, 0), 'left'), p(2, 1));    // RTL: left = next item
assert.deepStrictEqual(a.move(S, p(2, 1), 'right'), p(2, 0));
assert.deepStrictEqual(a.move(S, p(2, 3), 'left'), p(2, 3));    // row edge: stay
assert.deepStrictEqual(a.move(S, p(2, 0), 'right'), p(2, 0));
assert.deepStrictEqual(a.move(S, p(2, 1), 'down'), p(2, 5));
assert.deepStrictEqual(a.move(S, p(2, 7), 'down'), p(2, 9));    // short last row: clamp to last item
assert.deepStrictEqual(a.move(S, p(2, 9), 'down'), p(2, 9));    // bottom: stay
assert.deepStrictEqual(a.move(S, p(2, 6), 'up'), p(2, 2));
assert.deepStrictEqual(a.move(S, p(2, 3), 'up'), p(1, 3));      // into the section above
assert.deepStrictEqual(a.move(S, p(1, 4), 'up'), p(0, 0));
assert.deepStrictEqual(a.move(S, p(0, 0), 'down'), p(1, 0));
assert.deepStrictEqual(a.move(S, p(1, 4), 'down'), p(2, 3));    // column clamped to grid width
var G = [{ len: 114, cols: 6 }];
assert.deepStrictEqual(a.move(G, p(0, 2), 'pagedown', 5), p(0, 32));
assert.deepStrictEqual(a.move(G, p(0, 100), 'pagedown', 5), p(0, 113));
assert.deepStrictEqual(a.move(G, p(0, 20), 'pageup', 5), p(0, 2));

var R = [{ p: 1, k: 'م' }, { p: 1, k: 'ع' }, { k: 'ا' }, { k: 'ا' }, { k: 'ب' }];
var chips = a.letterChips(R);
assert.deepStrictEqual(chips, [{ k: '*', i: 0 }, { k: 'ا', i: 2 }, { k: 'ب', i: 4 }]);
assert.strictEqual(a.chipFor(chips, 1), 0);
assert.strictEqual(a.chipFor(chips, 3), 1);
assert.strictEqual(a.chipFor(chips, 4), 2);

// OK gate: one press that arrives as keydown 13 + click (either order) acts once; separate presses all act
var g = function (seq) {
  var last = null, acted = 0;
  seq.forEach(function (e) { var r = a.okGate(last, e[0], e[1]); last = r.last; acted += r.act ? 1 : 0; });
  return acted;
};
assert.strictEqual(g([['key', 0], ['click', 40]]), 1);
assert.strictEqual(g([['click', 0], ['key', 40]]), 1);
assert.strictEqual(g([['key', 0], ['click', 40], ['key', 150], ['click', 190]]), 2); // fast double press
assert.strictEqual(g([['click', 0], ['click', 100], ['click', 200]]), 3);              // pointer-only clicks
assert.strictEqual(g([['key', 0], ['key', 100]]), 2);                                  // keys only
assert.strictEqual(g([['key', 0], ['click', 400]]), 2);                                // far apart: two presses

// Pointer: element -> focus position
var e1 = {}, e2 = {}, e3 = {};
var secs = [{ items: [e1] }, { items: [e2, e3] }];
assert.deepStrictEqual(a.posOf(secs, e3), p(1, 1));
assert.deepStrictEqual(a.posOf(secs, e1), p(0, 0));
assert.strictEqual(a.posOf(secs, {}), null);
assert.strictEqual(a.posOf(secs, null), null);

// Screen saver request from the TV (payload seen on the 55UQ75006LG): refuse while visible
var req = '{ "returnValue": true, "timestamp": "2288806861", "state": "Active", "instantBoot": "on" }';
assert.deepStrictEqual(a.screenSaverReply(req, 'com.x', true), { clientName: 'com.x', ack: false, timestamp: '2288806861' });
assert.strictEqual(a.screenSaverReply(req, 'com.x', false).ack, true);
assert.strictEqual(a.screenSaverReply('{ "returnValue": true, "subscribed": true }', 'com.x', true), null);
// Search: loose Arabic matching
assert.strictEqual(a.norm('عبد الباسط'), a.norm('عبدالباسط'));          // spaces don't matter
assert.strictEqual(a.norm('أحمد'), a.norm('احمد'));                      // hamza forms
assert.strictEqual(a.norm('سورة'), a.norm('سوره'));                      // ة = ه
assert.strictEqual(a.norm('مصطفى'), a.norm('مصطفي'));                    // ى = ي
assert.strictEqual(a.norm('الْقُرْآنُ'), a.norm('القران'));               // diacritics
assert.strictEqual(a.norm('٦٧'), '67');                                   // Arabic-Indic digits
var NAMES = { 1: 'سورة الفاتحة', 18: 'سورة الكهف', 67: 'سورة الملك', 6: 'سورة الأنعام', 60: 'سورة الممتحنة' };
var nameOf = function (n) { return NAMES[n]; }, L = [1, 6, 18, 60, 67];
assert.deepStrictEqual(a.matchList(L, '', nameOf), L);                   // empty box: everything
assert.deepStrictEqual(a.matchList(L, 'الكهف', nameOf), [18]);
assert.deepStrictEqual(a.matchList(L, 'سورة الملك', nameOf), [67]);
assert.deepStrictEqual(a.matchList(L, 'انعام', nameOf), [6]);            // without the hamza
assert.deepStrictEqual(a.matchList(L, '6', nameOf), [6, 60, 67]);        // numbers: starting with
assert.deepStrictEqual(a.matchList(L, '٦٧', nameOf), [67]);
assert.deepStrictEqual(a.matchList(L, 'zzz', nameOf), []);
console.log('ok');
