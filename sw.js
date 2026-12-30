var BUILD = 1798611566, SHELL = 'quran-shell-' + BUILD;
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SHELL).then(function (c) {
    return c.addAll(['./', 'index.html', 'app.js', 'data.js', 'manifest.webmanifest', 'logo-192.png', 'logo-512.png'].concat(["fonts/f1.woff2", "fonts/f10.woff2", "fonts/f11.woff2", "fonts/f2.woff2", "fonts/f3.woff2", "fonts/f4.woff2", "fonts/f5.woff2", "fonts/f6.woff2", "fonts/f7.woff2", "fonts/f8.woff2", "fonts/f9.woff2", "fonts/fonts.css"])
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
