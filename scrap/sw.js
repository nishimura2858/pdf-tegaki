/* 電波がなくても開けるようにする（サービスワーカー）。読書ノートの dokusho/sw.js と同じ仕組み
   - アプリの部品（HTML・CSS・JS・アイコン・pdf.js など）を、この端末に取っておく
     JS・CSS のほとんどは読書ノート（../dokusho/）のものを使うので、それも一緒に取っておく
   - ページ本体（index.html）は「通信できればネットから、だめなら控えから」。更新はふだんどおり届く
   - ?v= 付きの部品とライブラリは「控えがあれば控えから」（v が変われば別の物として取り直す）
   - Googleのログイン・Drive・ログインサーバーへの通信は、取っておかない（いつもネットへ）
   - スクラップブックのページの絵そのものは、ここではなく IndexedDB に入れている（../dokusho/js/store.js）
   番号を上げるとき:
   - V: このアプリの番号（index.html の js/home.js・js/viewer.js・css/scrap.css の ?v= と、index.html の DK_APP_VER）
   - DK_V: 読書ノートの部品の番号（index.html の ../dokusho/… の ?v=。読書ノートの index.html と同じにする）
   - AUTH_V: 手書きノートと共通の ../js/config.js・../js/google-auth.js の番号
   キャッシュの名前は「scrapbook-」で始める（読書ノートの sw.js は「dokusho-」で始まるものを片づけるので、それと重ねない） */
var V = '10', DK_V = '38', AUTH_V = '101';
var CACHE = 'scrapbook-v' + V + '-' + DK_V + '-' + AUTH_V;
var D = '../dokusho/';
var CORE = [
  './',
  'css/scrap.css?v=' + V, 'js/home.js?v=' + V, 'js/viewer.js?v=' + V,
  D + 'css/app.css?v=' + DK_V,
  D + 'js/store.js?v=' + DK_V, D + 'js/source.js?v=' + DK_V, D + 'js/app.js?v=' + DK_V, D + 'js/toolbar.js?v=' + DK_V, D + 'js/pages.js?v=' + DK_V,
  D + 'js/drive.js?v=' + DK_V, D + 'js/notes.js?v=' + DK_V, D + 'js/scrap.js?v=' + DK_V, D + 'js/sync.js?v=' + DK_V, D + 'js/quick.js?v=' + DK_V,
  D + 'js/palette.js?v=' + DK_V, D + 'js/slide.js?v=' + DK_V,
  '../js/config.js?v=' + AUTH_V, '../js/google-auth.js?v=' + AUTH_V,
  'manifest.webmanifest', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'icons/favicon-32.png', 'icons/icon.svg',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    // 1つ取れなくても、ほかは取っておく
    return Promise.all(CORE.map(function (u) {
      return c.add(new Request(u, { cache: 'reload' })).catch(function (err) { console.warn('cache skip', u, err); });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('scrapbook-') === 0 && k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function cacheable(url) {
  if (url.origin === self.location.origin) return true;
  return url.hostname === 'cdnjs.cloudflare.com';
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (!cacheable(url)) return; // Google・Drive・ログインサーバーは、いつもネットへ

  // ページ本体: ネット優先（4秒で諦めて控えへ）
  if (req.mode === 'navigate') {
    e.respondWith(new Promise(function (resolve) {
      var done = false;
      function fallback() {
        if (done) return; done = true;
        caches.open(CACHE).then(function (c) { return c.match('./', { ignoreSearch: true }); }).then(function (r) {
          resolve(r || Response.error());
        });
      }
      var t = setTimeout(fallback, 4000);
      fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' })).then(function (res) {
        clearTimeout(t);
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put('./', copy); });
        }
        if (!done) { done = true; resolve(res); }
      }, function () { clearTimeout(t); fallback(); });
    }));
    return;
  }

  // 部品: 控え優先（このアプリの控えから）。なければネットから取って、控えに入れる
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone());
        return res;
      });
    });
  }));
});
