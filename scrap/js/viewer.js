/* 元のPDFを、切り抜いたページから見る（スクラップブックのアプリの中で。見るだけ）
   - Driveのファイルを、必要な所だけ（512KBずつ）取って表示する。端末には残さない
   - 出典を押したときの画面（../dokusho/js/scrap.js の askOriginal）から SrcView.open(from, id, url) で開く */
(function () {
  'use strict';
  var API = 'https://www.googleapis.com/drive/v3/files/', CH = 524288, MAXZ = 5;
  var el = null, stage, cv, msg, cur = null, tok = 0;
  var $ = function (s) { return el.querySelector(s); };

  function build() {
    el = document.createElement('div'); el.id = 'srcView'; el.hidden = true;
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', '元のPDF');
    el.innerHTML = '<div class="sv-head"><button class="btn sv-x">閉じる</button><span class="sv-name"></span>' +
      '<button class="btn sv-z" data-z="-1" aria-label="小さく">−</button><button class="btn sv-z" data-z="1" aria-label="大きく">＋</button></div>' +
      '<div class="sv-stage"><canvas></canvas><p class="sv-msg" role="status"></p></div>' +
      '<div class="sv-foot"><button class="btn" data-go="-1" aria-label="前のページ">‹</button><button class="btn sv-no" title="切り抜いたページへ戻る"></button><button class="btn" data-go="1" aria-label="次のページ">›</button></div>';
    document.body.appendChild(el);
    stage = $('.sv-stage'); cv = $('canvas'); msg = $('.sv-msg');
    el.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.classList.contains('sv-x')) close();
      else if (b.dataset.go) go(cur && cur.n + +b.dataset.go);
      else if (b.dataset.z) zoom(cur && cur.z * (b.dataset.z > 0 ? 1.25 : 0.8));
      else if (b.classList.contains('sv-no')) go(cur && cur.home);
    });
    document.addEventListener('keydown', function (e) {
      if (el.hidden) return;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(cur && cur.n + 1);
      else if (e.key === 'ArrowLeft') go(cur && cur.n - 1);
      else return;
      e.stopPropagation(); e.preventDefault();
    }, true);
    window.addEventListener('resize', function () { if (!el.hidden && cur && cur.doc) draw(); });
    touch();
  }

  // 1本指の横払い: ページを移る（拡大していないとき）。2本指: 拡大・縮小
  function touch() {
    var sw = null, pin = null;
    function two(t) { return { d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY) || 1, x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 }; }
    stage.addEventListener('touchstart', function (e) {
      if (e.touches.length === 2 && cur && cur.doc) {
        var p = two(e.touches), r = cv.getBoundingClientRect();
        sw = null;
        pin = { d: p.d, z: cur.z, k: 1, w: r.width, fx: (p.x - r.left) / r.width, fy: (p.y - r.top) / r.height };
      } else if (e.touches.length === 1) sw = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    stage.addEventListener('touchmove', function (e) {
      if (!pin || e.touches.length < 2) return;
      e.preventDefault();
      var p = two(e.touches);
      pin.k = Math.max(1 / pin.z, Math.min(MAXZ / pin.z, p.d / pin.d));
      cv.style.width = pin.w * pin.k + 'px';
      var r = cv.getBoundingClientRect(); // つまんだ所が、指の下から動かないように
      stage.scrollLeft += r.left + pin.fx * r.width - p.x; stage.scrollTop += r.top + pin.fy * r.height - p.y;
    }, { passive: false });
    function end(e) {
      if (pin) { if (e.touches.length < 2) { var z = pin.z * pin.k; pin = null; sw = null; if (cur) { cur.z = z; draw(); } } return; }
      if (!sw || e.type !== 'touchend') { sw = null; return; }
      var t = e.changedTouches[0], dx = t.clientX - sw.x, dy = t.clientY - sw.y; sw = null;
      if (cur && cur.z <= 1.01 && Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) go(cur.n + (dx < 0 ? 1 : -1));
    }
    stage.addEventListener('touchend', end); stage.addEventListener('touchcancel', end);
  }

  // begin から end の手前まで。範囲で返してくれないとき（200）は、丸ごと受け取って使い回す
  async function range(c, begin, end) {
    if (c.whole) return c.whole.subarray(begin, end);
    var token = await GAuth.ensure();
    if (!token) { var a = new Error('login'); a.status = 401; throw a; }
    var r = await fetch(API + encodeURIComponent(c.id) + '?alt=media&supportsAllDrives=true',
      { headers: { Authorization: 'Bearer ' + token, Range: 'bytes=' + begin + '-' + (end - 1) }, signal: c.ctrl.signal });
    if (!r.ok) { var e = new Error('http_' + r.status); e.status = r.status; throw e; }
    var u = new Uint8Array(await r.arrayBuffer());
    if (r.status === 206) return u;
    c.whole = u;
    return u.slice(begin, end);
  }
  function fail(c, e) {
    if (c !== cur || (e && e.name === 'AbortError')) return;
    console.error(e);
    if (e && e.status === 401) GAuth.invalidate();
    cv.hidden = true;
    say(e && e.status === 401 ? 'Googleドライブにログインし直してから、もう一度お試しください。'
      : e && e.name === 'PasswordException' ? 'パスワードのかかったPDFなので、ここでは開けません。Googleドライブで開いてください。'
      : 'PDFを読めませんでした。通信を確かめて、もう一度お試しください。');
  }
  function say(t) { msg.textContent = t || ''; msg.hidden = !t; }

  async function open(from, id) {
    if (!el) build();
    close();
    var c = cur = { id: id, n: Math.max(1, +from.page || 1), z: 1, ctrl: new AbortController() };
    c.home = c.n;
    $('.sv-name').textContent = from.name;
    $('.sv-no').textContent = c.n + 'ページ';
    cv.hidden = true; el.hidden = false; say('PDFを読んでいます…');
    try {
      var token = await GAuth.ensure();
      if (!token) { var e = new Error('login'); e.status = 401; throw e; }
      var size = +(await DriveX.meta(id, token, 'id,size')).size;
      if (c !== cur) return;
      if (!(size > 0)) throw new Error('no_size');
      var t = new pdfjsLib.PDFDataRangeTransport(size, null);
      t.requestDataRange = function (b, en) {
        range(c, b, Math.min(en, size)).then(function (u) { if (c === cur) t.onDataRange(b, u); }, function (er) { fail(c, er); });
      };
      c.task = pdfjsLib.getDocument({ range: t, length: size, disableAutoFetch: true, disableStream: true, rangeChunkSize: CH });
      var doc = await c.task.promise;
      if (c !== cur) return;
      c.doc = doc;
      if (c.home > doc.numPages) c.home = c.n = doc.numPages; // あとでページが減っていたとき
      await draw(true);
    } catch (er) { fail(c, er); }
  }
  function close() {
    tok++;
    var c = cur; cur = null;
    if (c) { c.ctrl.abort(); if (c.r) c.r.cancel(); if (c.task) { try { c.task.destroy(); } catch (e) {} } }
    if (el) { el.hidden = true; cv.width = cv.height = 0; }
  }
  function go(n) {
    if (!cur || !cur.doc || !(n >= 1) || n > cur.doc.numPages || n === cur.n) return;
    cur.n = n; draw(true);
  }
  function zoom(z) {
    if (!cur || !cur.doc) return;
    z = Math.max(1, Math.min(MAXZ, z)); if (z === cur.z) return;
    var fx = (stage.scrollLeft + stage.clientWidth / 2) / stage.scrollWidth, fy = (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight;
    cur.z = z;
    draw().then(function () { stage.scrollLeft = fx * stage.scrollWidth - stage.clientWidth / 2; stage.scrollTop = fy * stage.scrollHeight - stage.clientHeight / 2; });
  }
  // fresh: 別のページに移った（上の端から見せる）
  async function draw(fresh) {
    var c = cur, my = ++tok; if (!c) return;
    $('.sv-no').textContent = c.n + ' / ' + c.doc.numPages;
    $('[data-go="-1"]').disabled = c.n <= 1; $('[data-go="1"]').disabled = c.n >= c.doc.numPages;
    if (fresh) say(c.n + 'ページを読んでいます…');
    try {
      var p = await c.doc.getPage(c.n); if (my !== tok) return;
      var v1 = p.getViewport({ scale: 1 }), w = Math.min(stage.clientWidth - 16, 900) * c.z;
      var k = w / v1.width * Math.min(2, window.devicePixelRatio || 1);
      k = Math.min(k, Math.sqrt(16e6 / (v1.width * v1.height))); // iPadの canvas の上限
      var v = p.getViewport({ scale: k }), b = document.createElement('canvas');
      b.width = Math.max(1, Math.floor(v.width)); b.height = Math.max(1, Math.floor(v.height));
      if (c.r) c.r.cancel();
      c.r = p.render({ canvasContext: b.getContext('2d'), viewport: v });
      await c.r.promise; if (my !== tok) return;
      cv.width = b.width; cv.height = b.height; cv.getContext('2d').drawImage(b, 0, 0); b.width = b.height = 0;
      cv.style.width = w + 'px'; cv.hidden = false; say('');
      if (fresh) stage.scrollTo(0, 0);
    } catch (e) { if (my === tok && e.name !== 'RenderingCancelledException') fail(c, e); }
  }
  App.on('close', close);
  window.SrcView = { open: open, close: close };
})();
