#!/bin/bash
# Builds the phone web app (installable from Chrome on Android) into ./site from the shared page in ../app.
# Run: ./build.sh            build only
#      ./build.sh publish    build, then push ./site to GitHub Pages: https://quran-murattal.github.io/ (the link to share)
#                            and https://ahmad-hasasneh.github.io/quran-app/ (the first link, kept for people who installed from it)
# The public site never includes private lists (app/data-extra.js, ids above 900000).
set -euo pipefail
cd "$(dirname "$0")"
TV=../app
OUT=site
mkdir -p "$OUT"
find "$OUT" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +

cp "$TV/app.js" "$OUT/"
cp -R ../mac/fonts "$OUT/fonts"
touch "$OUT/.nojekyll"
# The logo. New file names, so phones that already have the app fetch the new picture.
sips -z 512 512 ../mac/icon-1024.png --out "$OUT/logo-512.png" >/dev/null
sips -z 192 192 ../mac/icon-1024.png --out "$OUT/logo-192.png" >/dev/null
cp icon-maskable-512.png "$OUT/logo-maskable-512.png" # full square, for Android to cut to its own shape

python3 -I - "$TV" "$OUT" <<'PY'
import json, os, re, sys, time
tv, out = sys.argv[1], sys.argv[2]
BUILD = int(time.time())  # the page and its service worker carry the same number: that is how the app knows a newer one is out

# data.js without the special lists
src = open(tv + '/data.js', encoding='utf-8').read()
suwar = re.search(r'var SUWAR = (\[.*?\]);', src, re.S).group(1)
reciters = json.loads(re.search(r'var RECITERS = (\[.*\]);', src, re.S).group(1))
for r in reciters:
    r['m'] = [m for m in r['m'] if m['i'] < 900000]
open(out + '/data.js', 'w', encoding='utf-8').write(
    '// Built by web/build.sh from app/data.js\nvar SUWAR = ' + suwar + ';\nvar RECITERS = ' +
    json.dumps(reciters, ensure_ascii=False, separators=(',', ':')) + ';\n')

# index.html: local fonts, phone flag, install manifest (app.js registers the service worker)
html = open(tv + '/index.html', encoding='utf-8').read()
html, n = re.subn(r'<link rel="stylesheet" href="https://fonts.googleapis.com[^>]*>', '<link rel="stylesheet" href="fonts/fonts.css">', html)
assert n == 1, 'font link not found'
html, n = re.subn(r'\s*<script src="data-extra.js"></script>[^\n]*', '', html)  # private lists never go online
assert n == 1, 'data-extra line not found'
html = html.replace('<meta charset="utf-8">', '''<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f3d2e">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="logo-192.png">''', 1)
html = html.replace('<script src="data.js"></script>', '<script>window.QURAN_PHONE = true; window.QURAN_BUILD = %d;</script>\n  <script src="data.js"></script>' % BUILD, 1)
assert 'QURAN_BUILD' in html and 'manifest.webmanifest' in html
open(out + '/index.html', 'w', encoding='utf-8').write(html)

json.dump({'name': 'القرآن الكريم', 'short_name': 'القرآن', 'lang': 'ar', 'dir': 'rtl', 'start_url': './', 'scope': './',
           'display': 'standalone', 'orientation': 'portrait',
           'related_applications': [{'platform': 'webapp', 'url': 'manifest.webmanifest'}],  # lets the page ask: installed right now? 'background_color': '#f2f5f0', 'theme_color': '#0f3d2e',
           'icons': [{'src': 'logo-192.png', 'sizes': '192x192', 'type': 'image/png'},
                     {'src': 'logo-512.png', 'sizes': '512x512', 'type': 'image/png'},
                     {'src': 'logo-maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]},
          open(out + '/manifest.webmanifest', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

# Service worker: the app itself works offline (network first, so updates arrive when online).
# Downloaded recitations live in their own cache ('quran-audio'), which updates never touch.
# A new worker waits until the app tells it to take over (app.js, startUpdates): at once on a fresh open, or when the user taps «تحديث».
fonts = json.dumps(['fonts/' + f for f in sorted(os.listdir(out + '/fonts')) if f.endswith(('.css', '.woff2'))])
open(out + '/sw.js', 'w').write('''var BUILD = %d, SHELL = 'quran-shell-' + BUILD;
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) {
    return c.addAll(['./', 'index.html', 'app.js', 'data.js', 'manifest.webmanifest', 'logo-192.png', 'logo-512.png'].concat(%s)
      .map(function (u) { return new Request(u, { cache: 'reload' }); })); // fresh copies, not the browser's
  }));
});
self.addEventListener('message', function (e) {
  if (e.data === 'build') e.ports[0].postMessage(BUILD);
  if (e.data === 'take') self.skipWaiting();
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return k.indexOf('quran-shell-') === 0 && k !== SHELL; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // recitations stream straight from mp3quran
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(function (res) { // always ask the server for the newest copy
    if (res.ok) { var copy = res.clone(); caches.open(SHELL).then(function (c) { c.put(e.request, copy); }); }
    return res;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true }).then(function (r) { return r || caches.match('index.html'); });
  }));
});
''' % (BUILD, fonts))
print('site built:', sum(len(r['m']) for r in reciters), 'lists')
PY

if [ "${1:-}" = publish ]; then
  cd "$OUT"
  git add -A
  git commit -q -m "Update the Quran web app" -m "Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>" || echo "nothing new to publish"
  git push -q https://github.com/quran-murattal/quran-murattal.github.io.git HEAD:main
  git push -q origin HEAD:gh-pages # the first link: same app, so nobody has to install again
  echo "published: https://quran-murattal.github.io/ and https://ahmad-hasasneh.github.io/quran-app/"
fi
