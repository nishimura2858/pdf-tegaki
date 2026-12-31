/* ページ一覧（左のサイドバー）と、PDFの中の文字の検索（手書きノートの js/pages.js を土台にしたもの）
   - 番号の横の ⌄ で、そのページのメニュー
     - 本: スクラップブックに入れる、回転、書き込みの消去
     - スクラップブック: 元の本を開く、書き込みの消去、削除。ページを長押しすると並べ替えられる */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var thumbs = $('thumbs'), side = $('sidebar');
  var THUMB_W = 132;

  /* ---------- ページ一覧 ---------- */
  var sideOpen = false, dirty = {}, queue = [], running = false, observer = null, built = false, startAt = 0;

  function runQueue() {
    if (running) return;
    // 一覧が滑り出している間は描かない（動きがカクカクしないように）
    var wait = startAt - performance.now();
    if (wait > 0) { setTimeout(runQueue, wait + 10); return; }
    var job = queue.shift(); if (!job) return;
    running = true;
    App.renderThumb(job.canvas, job.n, THUMB_W).catch(function (e) { console.error(e); })
      .then(function () { job.el.classList.add('ready'); running = false; runQueue(); });
  }
  function request(el) {
    var n = +el.dataset.n;
    if (queue.some(function (j) { return j.el === el; })) return;
    queue.push({ el: el, n: n, canvas: el.querySelector('canvas') });
    runQueue();
  }
  function build() {
    if (observer) observer.disconnect();
    queue = []; thumbs.textContent = '';
    if (!S.hasFile) return;
    built = true;
    observer = new IntersectionObserver(function (ents) {
      ents.forEach(function (en) {
        if (en.isIntersecting && !en.target.dataset.done) { en.target.dataset.done = '1'; request(en.target); }
      });
    }, { root: side, rootMargin: '300px 0px' });
    for (var n = 1; n <= S.total; n++) {
      var el = document.createElement('button');
      el.className = 'thumb'; el.dataset.n = n;
      el.innerHTML = '<span class="paper"><canvas></canvas></span><span class="tfoot"><span class="num">' + n + '</span>' +
        '<span class="tmore" aria-label="' + n + 'ページ目のメニュー"><svg viewBox="0 0 24 24"><path d="M7 10l5 5 5-5"/></svg></span></span>';
      var e = App.pageEntry(n);
      el.querySelector('.paper').style.aspectRatio = e.src > 0 ? '' : (e.w + ' / ' + e.h);
      thumbs.appendChild(el);
      observer.observe(el);
    }
    mark();
  }
  function mark() {
    thumbs.querySelectorAll('.thumb').forEach(function (t) { t.classList.toggle('on', +t.dataset.n === S.page); });
    var cur = thumbs.querySelector('.thumb.on');
    if (cur && sideOpen) {
      var r = cur.getBoundingClientRect(), sr = side.getBoundingClientRect();
      if (r.top < sr.top || r.bottom > sr.bottom) cur.scrollIntoView({ block: 'center' });
    }
  }
  function refreshDirty() {
    Object.keys(dirty).forEach(function (n) {
      var el = thumbs.querySelector('.thumb[data-n="' + n + '"]');
      if (el && el.dataset.done) request(el);
    });
    dirty = {};
  }
  // 一覧は紙の上に重ねて出す（紙の大きさは変えない）。一度作った小さな絵は使い回す
  function setSide(v) {
    sideOpen = v;
    if (v) {
      startAt = performance.now() + 320;
      if (!built) build(); else { mark(); refreshDirty(); }
    }
    document.body.classList.toggle('side-open', v);
    $('sideBtn').classList.toggle('on', v);
  }
  // 一覧の外（紙・上のバーなど）をさわったら、一覧を閉じる。さわった操作（書く・めくる・ボタン）は、そのまま続く。
  // 一覧から開いたメニュー・窓の中は別（閉じない）
  document.addEventListener('pointerdown', function (e) {
    if (!sideOpen || !e.target.closest) return;
    if (side.contains(e.target) || e.target.closest('#sideBtn, .pop, #shareDlg')) return;
    setSide(false);
  }, true);
  $('sideBtn').addEventListener('click', function () {
    if (!S.hasFile) { App.setStatus('先にPDFを開いてください'); return; }
    setSide(!sideOpen);
  });
  thumbs.addEventListener('click', function (e) {
    if (Date.now() < noClickUntil) return; // 並べ替えで指を離したとき
    var m = e.target.closest('.tmore');
    if (m) { pageMenu(+m.closest('.thumb').dataset.n, m); return; }
    var t = e.target.closest('.thumb'); if (t) App.goPage(+t.dataset.n);
  });

  /* ---------- ページのメニュー ---------- */
  var pm = document.createElement('div'), pmN = 0;
  pm.className = 'pop menu'; pm.id = 'pageMenu';
  pm.innerHTML = '<div class="mhead"></div>' +
    '<button class="item k-book" data-pm="scrap">スクラップブックに入れる</button>' +
    '<button class="item k-scrap" data-pm="src">' + (window.DK_APP === 'scrap' ? '元のPDFを開く' : '元の本を開く') + '</button>' +
    '<button class="item k-scrap" data-pm="piece">切り抜きを動かす・大きさを変える</button>' +
    '<button class="item check k-scrap" data-pm="bw" aria-pressed="false">白黒にする<small>書き込み・付箋の色はそのまま</small></button>' +
    '<button class="item k-book" data-pm="rot">右に90°回転（書き込みも一緒に）</button>' +
    '<div class="mline"></div>' +
    '<button class="item" data-pm="clear">書き込みを消去</button>' +
    '<button class="item danger k-scrap" data-pm="del">ページを削除</button>' +
    '<div class="mhead k-scrap">並べ替え: ページを長押しして、動かしたい場所へ</div>';
  document.body.appendChild(pm);
  function pageMenu(n, anchor) {
    pmN = n;
    pm.querySelector('.mhead').textContent = n + 'ページ目';
    pm.querySelector('[data-pm="del"]').disabled = S.total <= 1;
    pm.querySelector('[data-pm="src"]').disabled = !(window.Scrap && Scrap.sourceOf(n));
    pm.querySelector('[data-pm="piece"]').hidden = !(window.Scrap && Scrap.isPiece(n));
    pm.querySelector('[data-pm="bw"]').setAttribute('aria-pressed', window.Scrap && Scrap.isBw(n) ? 'true' : 'false');
    App.toolbar.showPop(pm, anchor);
    if (!pm.classList.contains('open')) return;
    // 一覧の右どなりに出す
    var r = anchor.getBoundingClientRect(), sr = side.getBoundingClientRect(), h = pm.offsetHeight;
    var cy = r.top + r.height / 2, top = Math.max(8, Math.min(window.innerHeight - h - 8, cy - h / 2));
    pm.classList.remove('up'); pm.classList.add('side');
    pm.style.left = (sr.right + 12) + 'px'; pm.style.top = top + 'px';
    pm.style.setProperty('--ay', (cy - top) + 'px');
  }
  pm.addEventListener('click', function (e) {
    var b = e.target.closest('[data-pm]'); if (!b || !pmN) return;
    var n = pmN, a = b.dataset.pm;
    App.toolbar.closePops();
    if (a === 'scrap') Scrap.pick([n], thumbs.querySelector('.thumb[data-n="' + n + '"] .tmore') || $('scrapBtn'));
    else if (a === 'src') Scrap.openSource(n);
    else if (a === 'bw') Scrap.setBw(n, !Scrap.isBw(n));
    else if (a === 'piece') { setSide(false); Scrap.editPiece(n); }
    else if (a === 'rot') App.rotatePage(n);
    else if (a === 'clear') App.clearPageAt(n);
    else if (a === 'del') App.deletePage(n);
  });

  /* ---------- 長押しで並べ替え ---------- */
  var HOLD = 380, dg = null, noClickUntil = 0;
  function dgCancel() { if (dg) clearTimeout(dg.timer); dg = null; }
  thumbs.addEventListener('pointerdown', function (e) {
    var t = e.target.closest('.thumb');
    if (!t || dg || e.target.closest('.tmore') || S.total < 2 || S.kind !== 'scrap') return;
    dg = { el: t, n: +t.dataset.n, id: e.pointerId, x: e.clientX, y: e.clientY, on: false };
    dg.timer = setTimeout(lift, HOLD);
  });
  thumbs.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  function lift() {
    if (!dg) return;
    dg.on = true;
    var t = dg.el, r = t.querySelector('.paper').getBoundingClientRect();
    try { t.setPointerCapture(dg.id); } catch (er) {}
    // 指についてくる、ページの絵
    var g = document.createElement('div'); g.className = 'thumb-ghost';
    g.style.width = r.width + 'px'; g.style.height = r.height + 'px';
    var src = t.querySelector('canvas');
    if (src && src.width) { var c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0); g.appendChild(c); }
    document.body.appendChild(g);
    dg.ghost = g; dg.dx = dg.x - r.left; dg.dy = dg.y - r.top;
    t.classList.add('dragging');
    moveGhost(dg.x, dg.y);
    if (navigator.vibrate) try { navigator.vibrate(10); } catch (er) {}
    dg.scroll = setInterval(autoScroll, 16);
  }
  function moveGhost(x, y) {
    dg.cx = x; dg.cy = y;
    dg.ghost.style.transform = 'translate3d(' + (x - dg.dx) + 'px,' + (y - dg.dy) + 'px,0) scale(1.06)';
    // 指の高さに合わせて、持ち上げたページの場所を入れかえる（ほかのページがよける）
    var list = Array.prototype.filter.call(thumbs.children, function (el) { return el !== dg.el; }), before = null;
    for (var i = 0; i < list.length; i++) {
      var rr = list[i].getBoundingClientRect();
      if (y < rr.top + rr.height / 2) { before = list[i]; break; }
    }
    if (dg.el.nextSibling !== before || (before === null && thumbs.lastChild !== dg.el)) thumbs.insertBefore(dg.el, before);
  }
  function autoScroll() {
    if (!dg || !dg.on) return;
    var sr = side.getBoundingClientRect(), v = 0, edge = 70;
    if (dg.cy < sr.top + edge) v = -Math.ceil((sr.top + edge - dg.cy) / 6);
    else if (dg.cy > sr.bottom - edge) v = Math.ceil((dg.cy - sr.bottom + edge) / 6);
    if (v) { side.scrollTop += v; moveGhost(dg.cx, dg.cy); }
  }
  window.addEventListener('pointermove', function (e) {
    if (!dg || e.pointerId !== dg.id) return;
    if (!dg.on) { if (Math.hypot(e.clientX - dg.x, e.clientY - dg.y) > 8) dgCancel(); return; } // スクロールしようとした
    e.preventDefault();
    moveGhost(e.clientX, e.clientY);
  }, { passive: false });
  function drop(e, cancel) {
    if (!dg || e.pointerId !== dg.id) return;
    var d = dg; dgCancel();
    if (!d.on) return;
    clearInterval(d.scroll);
    d.ghost.remove(); d.el.classList.remove('dragging');
    noClickUntil = Date.now() + 400;
    var to = Array.prototype.indexOf.call(thumbs.children, d.el) + 1;
    if (cancel || to === d.n) { build(); return; }
    App.movePage(d.n, to); // 一覧は作り直される
  }
  window.addEventListener('pointerup', function (e) { drop(e, false); });
  window.addEventListener('pointercancel', function (e) { drop(e, true); });
  var dt = null;
  App.on('data', function () {
    dirty[S.page] = 1;
    if (!sideOpen) return;
    clearTimeout(dt); dt = setTimeout(refreshDirty, 900);
  });
  App.on('repaint', function (n) { if (n) dirty[n] = 1; if (sideOpen) refreshDirty(); });
  App.on('page', function () { if (sideOpen) mark(); showMarks(); });
  App.on('layout', function () { built = false; if (sideOpen) build(); });
  App.on('open', function () { textCache = {}; query = ''; clearMarks(); built = false; if (sideOpen) build(); });

  /* ---------- 本のボタンで出る「本の小口」でパラパラめくる ----------
     上の本のボタンを押すと、本を開いたようなポップアップが出る。
     開いている見開き（2ページ）は半分ずつ、ほかのページは端（小口）だけが少し見える。
     指でなぞるとパラパラめくれて、指を離したらそのページへ移る */
  var book = $('book'), stage = $('bookStage'), edge = $('bookEdge');
  var bk = {
    on: false, f: 1, show: 1, intro: 1, introAt: 0, raf: 0, leaves: {}, g: null,
    W: 300, H: 420, top: 0, cx: 0, sw: 0, closing: 0
  };

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function pageAspect() {
    var w = $('wrap');
    return (w && w.offsetWidth && w.offsetHeight) ? w.offsetWidth / w.offsetHeight : 0.707;
  }
  /* 本のしくみ: どのページも真ん中の「背」でとじてある。
     開いている見開きは手前に起き上がっていて（真正面からは半分くらいの幅に見える）、
     その下のページは少しずつ寝ていくので、外側の端（小口）だけが重なって見える。
     ページ i の位置 s = i - f - 0.5（マイナスは左側）から、背からの角度 θ を決める。
     θ: 0° = 右に寝ている、90° = まっすぐ立っている、180° = 左に寝ている */
  function edgeFrac(a) { return 1 - 0.5 * Math.exp(-0.1 * (a - 0.5)); } // 正面から見える幅（ページの幅に対する割合）
  function leafAngle(s) {
    var as = Math.abs(s);
    if (as < 0.5) return 90 - 60 * s;                 // めくっている途中のページ（背を軸に回る）
    var th = Math.acos(edgeFrac(as)) * 180 / Math.PI;  // 開いた見開きは60°、下のページほど寝ていく
    return s > 0 ? th : 180 - th;
  }
  function measure() {
    var r = { width: stage.offsetWidth, height: stage.offsetHeight }; // 広がる途中でも、本来の大きさで
    bk.sw = r.width; bk.cx = r.width / 2;
    var a = pageAspect();
    var H = Math.max(120, r.height * 0.72), W = H * a;
    if (W > r.width * 0.4) { W = r.width * 0.4; H = W / a; }
    bk.W = W; bk.H = H; bk.top = Math.max(6, (r.height - H) / 2);
  }

  /* 小さな絵は2段構え。
     - 粗い絵（lo）: 全ページぶんを先に、少しずつ描いておく（速くめくっても数字だけにならないように）
     - きれいな絵（hi）: 開いているあたりだけ描く。描けたら差しかえる */
  var lo = {}, hi = {}, hiOrder = [], HI_KEEP = 40, LO_MAX = 360, LO_W = 66, rBusy = false, rTimer = 0;
  function bkDrop(n) {
    delete lo[n];
    if (hi[n]) { delete hi[n]; hiOrder = hiOrder.filter(function (k) { return k !== n; }); }
    var el = bk.leaves[n];
    if (el) { el.textContent = ''; fillLeaf(el, n); }
    pumpSoon(1500);
  }
  function bkClear() { lo = {}; hi = {}; hiOrder = []; pumpSoon(1500); }
  function loRange() { // 粗い絵を用意する範囲（ページがとても多いときは、今のページのまわりだけ）
    // 本は何百ページもあるので、めくって探す画面を開いていない間は、今のページのまわり40ページだけ用意する
    // （読んでいる裏で、全ページを描き続けて電池を使わないように）
    var max = bk.on ? LO_MAX : 40;
    var c = bk.on ? Math.round(bk.show) : S.page, half = max / 2;
    var a = Math.max(1, c - half), b = Math.min(S.total, a + max - 1);
    return [Math.max(1, b - max + 1), b];
  }
  function nextJob() {
    if (!S.hasFile || !S.total) return null;
    var c0 = bk.on ? Math.round(bk.show) : S.page, dir = bk.on ? (bk.f >= bk.show ? 1 : -1) : 1, d, n, k;
    if (bk.on) {
      // 1) 見開きと、すぐ隣はきれいな絵で
      for (d = 0; d <= 2; d++) for (k = 0; k < 2; k++) {
        n = c0 + (k ? -d : d + 1); if (n >= 1 && n <= S.total && !hi[n]) return { n: n, hi: true };
      }
      // 2) めくっている向きの先は、粗い絵を急いで
      for (d = 0; d <= 40; d++) {
        n = c0 + dir * d; if (n >= 1 && n <= S.total && !lo[n] && !hi[n]) return { n: n };
        n = c0 - dir * d; if (d <= 12 && n >= 1 && n <= S.total && !lo[n] && !hi[n]) return { n: n };
      }
      // 3) 少し先まで、きれいな絵で
      for (d = 3; d <= 7; d++) for (k = 0; k < 2; k++) {
        n = c0 + (k ? -d : d + 1); if (n >= 1 && n <= S.total && !hi[n]) return { n: n, hi: true };
      }
    }
    // 4) 残りの粗い絵（今のページに近い順）
    var r = loRange();
    for (d = 0; d <= S.total; d++) {
      n = c0 + d; if (n >= r[0] && n <= r[1] && !lo[n]) return { n: n };
      n = c0 - d; if (n >= r[0] && n <= r[1] && !lo[n]) return { n: n };
      if (c0 + d > r[1] && c0 - d < r[0]) break;
    }
    return null;
  }
  function pumpSoon(ms) { clearTimeout(rTimer); rTimer = setTimeout(bkPump, ms || 0); }
  function bkPump() {
    if (rBusy) return;
    var job = nextJob(); if (!job) return;
    rBusy = true;
    var c = document.createElement('canvas'), n = job.n;
    var w = job.hi ? Math.round(Math.min(bk.W, 230)) : LO_W;
    App.renderThumb(c, n, w).then(function () {
      if (job.hi) {
        hi[n] = c; hiOrder.push(n);
        while (hiOrder.length > HI_KEEP) {
          var old = hiOrder.shift();
          if (bk.on && Math.abs(old - bk.show) < 8) { hiOrder.push(old); break; } // 見えているものは捨てない
          delete hi[old];
        }
      } else lo[n] = c;
      var el = bk.leaves[n];
      if (el) fillLeaf(el, n);
    }).catch(function (e) { console.error(e); }).then(function () {
      rBusy = false;
      // 本を開いている間はすぐ次へ。閉じているときは、書く邪魔にならないよう間をあけて
      if (bk.on) setTimeout(bkPump, 0); else pumpSoon(60);
    });
  }
  // いちばんきれいな絵を入れる（なければ数字だけの紙）
  function fillLeaf(el, n) {
    var c = hi[n] || lo[n];
    var cur = el.querySelector('canvas');
    if (c) {
      if (cur === c) return;
      c.style.width = ''; c.style.height = '';
      if (cur) cur.remove();
      el.insertBefore(c, el.firstChild);
      var ph = el.querySelector('.ph'); if (ph) ph.remove();
    } else if (!el.querySelector('.ph')) {
      var p2 = document.createElement('span'); p2.className = 'ph'; p2.textContent = n;
      el.appendChild(p2);
    }
  }
  function makeLeaf(n) {
    var el = document.createElement('div');
    el.className = 'leaf'; el.dataset.n = n;
    fillLeaf(el, n);
    stage.appendChild(el);
    return el;
  }

  /* 並べて描く（毎フレーム） */
  function layout() {
    var f = bk.show, u = bk.intro, W = bk.W, H = bk.H, cx = bk.cx;
    var used = {}, sel = clamp(Math.round(bk.f), 1, S.total);
    var lo = Math.max(1, Math.floor(f) - 34), hi = Math.min(S.total, Math.ceil(f) + 35);
    function place(i) {
      var sp = i - f - 0.5;
      var th = 90 + (leafAngle(sp) - 90) * u;          // 開くときは、立った本から広がる
      used[i] = 1;
      var el = bk.leaves[i] || (bk.leaves[i] = makeLeaf(i));
      var right = th <= 90;
      var lift = right ? th : 180 - th;                 // 寝た状態から何度起きているか
      el.style.width = W + 'px'; el.style.height = H + 'px';
      el.style.transformOrigin = right ? '0 50%' : '100% 50%';
      el.style.transform = 'translate3d(' + (right ? cx : cx - W) + 'px,' + bk.top + 'px,0) rotateY(' + (right ? -lift : lift) + 'deg)';
      el.style.zIndex = String(2000 - Math.round(Math.abs(sp) * 20));
      el.style.setProperty('--dir', right ? '270deg' : '90deg');
      el.style.setProperty('--ex', right ? '-1px' : '1px');
      var l = lift / 90;
      el.style.setProperty('--sh', (0.06 + 0.34 * l * l).toFixed(3));
      el.classList.toggle('mid', Math.abs(sp) < 1.5);
      el.classList.toggle('sel', i === sel && Math.abs(sp) < 1.5);
      var ph = el.firstChild && el.firstChild.className === 'ph' ? el.firstChild : null;
      if (ph) ph.style.opacity = Math.abs(sp) < 3 ? 1 : 0;
    }
    for (var i = lo; i <= hi; i++) place(i);
    // いちばん下（表紙・裏表紙側）のページは、遠くても敷いておく
    if (lo > 1) place(1);
    if (hi < S.total) place(S.total);
    Object.keys(bk.leaves).forEach(function (k) {
      if (!used[k]) { bk.leaves[k].remove(); delete bk.leaves[k]; }
    });
    $('bookNo').textContent = sel;
    $('bookOf').textContent = '/ ' + S.total + ' ページ';
    edge.querySelector('.mark').style.left = (S.total > 1 ? (bk.f - 1) / (S.total - 1) * 100 : 50) + '%';
  }
  function tick() {
    bk.raf = 0;
    if (!bk.on) return;
    var now = performance.now();
    if (bk.intro < 1) { var t = clamp((now - bk.introAt) / 280, 0, 1); bk.intro = 1 - Math.pow(1 - t, 3); }
    var diff = bk.f - bk.show;
    bk.show += Math.abs(diff) < 0.003 ? diff : diff * 0.38;
    layout();
    bkPump();
    if (bk.intro < 1 || bk.show !== bk.f || bk.g) bk.raf = requestAnimationFrame(tick);
  }
  function kick() { if (!bk.raf) bk.raf = requestAnimationFrame(tick); }

  // ポップアップの大きさと位置: 押したボタンの下に、そこから広がるように出す
  function placePop(from) {
    var m = $('main').getBoundingClientRect();
    var w = Math.min(m.width - 24, 780), h = Math.min(m.height - 20, Math.max(360, Math.min(560, m.height * 0.72)));
    var r = from ? from.getBoundingClientRect() : { left: m.left + 12, right: m.left + 12, top: m.top, bottom: m.top, width: 0, height: 0 };
    var ax = r.left + r.width / 2 - m.left, ay = r.top + r.height / 2 - m.top;
    var left, top;
    if (r.bottom <= m.top + 2) { left = r.left - m.left - 8; top = 8; }            // 上のボタンから: 真下に
    else { left = r.right - m.left + 12; top = ay - h * 0.4; }                       // ページ一覧から: 右どなりに
    left = clamp(left, 12, m.width - w - 12); top = clamp(top, 8, m.height - h - 10);
    book.style.left = left + 'px'; book.style.top = top + 'px';
    book.style.width = w + 'px'; book.style.height = h + 'px';
    book.style.transformOrigin = (ax - left) + 'px ' + (ay - top) + 'px';
  }
  function bookOpen(n, from) {
    if (!S.hasFile || bk.on) return;
    clearTimeout(bk.closing);
    bk.on = true; bk.f = bk.show = clamp(n || S.page, 1, S.total);
    bk.intro = 0; bk.introAt = performance.now();
    App.toolbar && App.toolbar.closePops && App.toolbar.closePops();
    placePop(from);
    book.classList.add('on'); $('bookShade').classList.add('on'); document.body.classList.add('book-open'); $('bookBtn').classList.add('on');
    measure();
    void book.offsetWidth; book.classList.add('show'); $('bookShade').classList.add('show');
    kick(); bkPump();
  }
  function bookClose(go) {
    if (!bk.on) return;
    var n = clamp(Math.round(bk.f), 1, S.total);
    bk.on = false; bk.g = null; pumpSoon(400);
    book.classList.remove('show'); $('bookShade').classList.remove('show'); document.body.classList.remove('book-open'); $('bookBtn').classList.remove('on');
    if (go && n !== S.page) App.goPage(n);
    bk.closing = setTimeout(function () {
      book.classList.remove('on'); $('bookShade').classList.remove('on');
      stage.textContent = ''; bk.leaves = {};
    }, 200);
  }

  /* なぞる */
  function pagePx() { return Math.max(12, bk.W * 0.06); }
  function gStart(e, mode) {
    bk.g = { id: e.pointerId, mode: mode, x0: e.clientX, y0: e.clientY, f0: bk.f, moved: mode === 'abs', axis: null };
    if (mode === 'abs') absMove(e.clientX);
    kick();
  }
  function absMove(x) {
    var r = edge.getBoundingClientRect();
    bk.f = 1 + clamp((x - r.left) / r.width, 0, 1) * (S.total - 1);
    kick();
  }
  function gMove(e) {
    var g = bk.g; if (!g || e.pointerId !== g.id) return;
    e.preventDefault();
    if (g.mode === 'abs') { absMove(e.clientX); return; }
    var dx = e.clientX - g.x0, dy = e.clientY - g.y0;
    if (!g.axis) {
      if (Math.hypot(dx, dy) < 8) return;
      g.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'; g.moved = true;
      g.x0 = e.clientX; g.y0 = e.clientY; dx = dy = 0;
    }
    // 横: 指についてページが流れる（右へなぞると前のページ）。縦: 下へなぞると後ろのページ
    var df = g.axis === 'x' ? -dx / pagePx() : dy / pagePx();
    bk.f = clamp(g.f0 + df, 1, S.total);
    kick();
  }
  function gEnd(e, cancel) {
    var g = bk.g; if (!g || e.pointerId !== g.id) return;
    bk.g = null;
    if (cancel) { kick(); return; }
    if (g.moved) {
      bk.f = clamp(Math.round(bk.f), 1, S.total); kick();
      setTimeout(function () { bookClose(true); }, 120);
      return;
    }
    // タップ: 押したページへ。ページの外なら閉じる
    var hit = document.elementFromPoint(e.clientX, e.clientY);
    var leaf = hit && hit.closest && hit.closest('#bookStage .leaf');
    if (leaf) { bk.f = +leaf.dataset.n; kick(); setTimeout(function () { bookClose(true); }, 140); }
    else if (hit === stage) bookClose(false);
  }
  stage.addEventListener('pointerdown', function (e) { if (bk.on && !bk.g) { e.preventDefault(); gStart(e, 'rel'); } });
  edge.addEventListener('pointerdown', function (e) { if (bk.on && !bk.g) { e.preventDefault(); gStart(e, 'abs'); } });
  window.addEventListener('pointermove', gMove, { passive: false });
  window.addEventListener('pointerup', function (e) { gEnd(e, false); });
  window.addEventListener('pointercancel', function (e) { gEnd(e, true); });
  // なぞっている間は、画面がスクロールしないように
  document.addEventListener('touchmove', function (e) { if (bk.g || bk.on || (dg && dg.on)) e.preventDefault(); }, { passive: false });
  $('bookClose').addEventListener('click', function () { bookClose(false); });
  $('bookShade').addEventListener('pointerdown', function (e) { if (bk.on && !bk.g) { e.preventDefault(); bookClose(false); } });
  book.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  window.addEventListener('resize', function () { if (bk.on) bookClose(false); });

  /* 本のボタン
     - 短く押す: 「本（横向きで見開き・左右にめくる）」と「縦スクロール（ページが下へ続く）」を切りかえる
     - 長押し: 本のようにパラパラめくって探す画面を、ボタンの下にポップアップで開く（開いているときに押すと閉じる） */
  var bookBtn = $('bookBtn'), bpress = null, BOOK_HOLD = 450;
  var ICON_BOOK = '<svg viewBox="0 0 24 24"><path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5c-3.5-.5-6.5 0-8.5 1.5z"/><path d="M12 6.5v13"/></svg>';
  var ICON_VERT = '<svg viewBox="0 0 24 24"><rect x="6" y="2.5" width="12" height="8.5" rx="1.5"/><rect x="6" y="13" width="12" height="8.5" rx="1.5"/></svg>';
  function bookIcon() {
    bookBtn.innerHTML = S.vert ? ICON_VERT : ICON_BOOK;
    var t = (S.vert ? '縦スクロール' : App.twoUp() ? '本（横向きで見開き）' : '本（1ページずつ）') + '。押すと切りかえ、長押しでめくって探す';
    bookBtn.title = t; bookBtn.setAttribute('aria-label', t);
  }
  bookIcon();
  App.on('vert', bookIcon);
  App.on('twoup', bookIcon); App.on('open', bookIcon);
  bookBtn.addEventListener('pointerdown', function (e) {
    if (bpress) return;
    bpress = { long: false, timer: setTimeout(function () {
      bpress.long = true;
      if (!S.hasFile) return;
      if (!bk.on) bookOpen(S.page, bookBtn);
    }, BOOK_HOLD) };
  });
  function bookUp() { if (bpress) clearTimeout(bpress.timer); }
  bookBtn.addEventListener('pointerup', bookUp);
  bookBtn.addEventListener('pointercancel', function () { bookUp(); bpress = null; });
  bookBtn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  bookBtn.addEventListener('click', function (e) {
    var p = bpress; bpress = null;
    if (p && p.long) return; // 長押しで開いたあと
    if (bk.on) { bookClose(false); return; }
    App.setVert(!S.vert);
    App.setStatus(S.vert ? '縦スクロール: ページが下へ続きます（長押しで、めくって探す画面）' : (App.twoUp() ? '本: 横向きでは見開きで、' : '本: 1ページずつ、') + '左右にめくります（長押しで、めくって探す画面）');
  });
  App.on('data', function () { bkDrop(S.page); });
  App.on('layout', function () { if (bk.on) bookClose(false); bkClear(); });
  App.on('open', function () { if (bk.on) bookClose(false); bkClear(); });
  App.bookOpen = bookOpen;

  /* ---------- 検索 ---------- */
  var textCache = {}, query = '', input = null, timer = null;
  // 全角の英数字を半角に、大文字を小文字にそろえる（文字数は変えない）
  function norm(s) {
    return String(s).replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/　/g, ' ').toLowerCase();
  }
  async function pageText(src) {
    if (textCache[src]) return textCache[src];
    var page = await S.pdf.getPage(src);
    var vp = page.getViewport({ scale: 1 });
    var tc = await page.getTextContent();
    var text = '', parts = [];
    tc.items.forEach(function (it) {
      if (typeof it.str !== 'string') return;
      var start = text.length;
      text += it.str;
      var tx = pdfjsLib.Util.transform(vp.transform, it.transform);
      var fh = Math.hypot(tx[2], tx[3]);
      parts.push({ s: start, e: text.length, x: tx[4], y: tx[5] - fh, w: it.width * vp.scale, h: fh, W: vp.width, H: vp.height });
      if (it.hasEOL) text += ' ';
    });
    return (textCache[src] = { text: norm(text), raw: text, parts: parts });
  }
  // 見つかった場所を、ページ上の四角（ページに対する割合）にする
  function rects(t, ms, me) {
    var out = [];
    t.parts.forEach(function (p) {
      if (p.e <= ms || p.s >= me || p.e === p.s) return;
      var len = p.e - p.s, a = Math.max(ms, p.s) - p.s, b = Math.min(me, p.e) - p.s;
      out.push({ x: (p.x + p.w * a / len) / p.W, y: p.y / p.H, w: p.w * (b - a) / len / p.W, h: p.h / p.H });
    });
    return out;
  }
  async function run() {
    var q = norm(input ? input.value : '').trim();
    query = q;
    var res = $('searchResults'), info = $('searchInfo');
    res.textContent = '';
    clearMarks();
    if (!q) { info.textContent = '本の中の文字を探します（スキャンしただけで、文字が画像のままの本は探せません）'; return; }
    if (!S.pdf || S.pdf.isImages) { info.textContent = 'スクラップブックには、探せる文字がありません'; return; }
    info.textContent = '探しています…';
    var count = 0, html = [];
    for (var n = 1; n <= S.total; n++) {
      var e = App.pageEntry(n);
      if (!(e.src > 0)) continue;
      var t;
      try { t = await pageText(e.src); } catch (err) { console.error(err); continue; }
      if (q !== query) return; // 入力が変わった
      var i = t.text.indexOf(q);
      while (i >= 0 && count < 200) {
        count++;
        var a = Math.max(0, i - 14), b = Math.min(t.raw.length, i + q.length + 24);
        html.push('<button class="hit" data-n="' + n + '"><span class="pn">' + n + 'ページ</span><span class="snip">' +
          esc(t.raw.slice(a, i)) + '<mark>' + esc(t.raw.slice(i, i + q.length)) + '</mark>' + esc(t.raw.slice(i + q.length, b)) + '</span></button>');
        i = t.text.indexOf(q, i + q.length);
      }
    }
    info.textContent = count ? count + '件見つかりました' + (count >= 200 ? '（最初の200件）' : '') : '見つかりませんでした（スキャンしただけで、文字が画像のままの本は探せません）';
    res.innerHTML = html.join('');
    showMarks();
  }
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // 回したページでは、印の四角も同じだけ右に回す
  function turn(r, rot) {
    for (var k = 0; k < rot; k += 90) r = { x: 1 - (r.y + r.h), y: r.x, w: r.h, h: r.w };
    return r;
  }
  // 今のページで見つかった場所に、黄色い印をつける
  function clearMarks() { $('marks').textContent = ''; }
  async function showMarks() {
    clearMarks();
    if (!query || !S.pdf || !S.hasFile) return;
    var e = App.pageEntry(S.page); if (!(e.src > 0)) return;
    var q = query, t = await pageText(e.src);
    if (q !== query) return;
    var html = [], i = t.text.indexOf(q);
    while (i >= 0) {
      rects(t, i, i + q.length).map(function (r) { return turn(r, e.rot || 0); }).forEach(function (r) {
        html.push('<i style="left:' + (r.x * 100) + '%;top:' + (r.y * 100) + '%;width:' + (r.w * 100) + '%;height:' + (r.h * 100) + '%"></i>');
      });
      i = t.text.indexOf(q, i + q.length);
    }
    $('marks').innerHTML = html.join('');
  }

  $('sideSearch').addEventListener('click', function (e) {
    if (!S.hasFile) { App.setStatus('先にPDFを開いてください'); return; }
    var pop = $('searchPop');
    App.toolbar.showPop(pop, e.currentTarget);
    if (!pop.classList.contains('open')) return;
    // 文字入力欄はページに常に置かず、開いたときだけ作る（スクリブル対策）
    if (!input) {
      input = document.createElement('input');
      input.type = 'search'; input.id = 'searchInput'; input.placeholder = '本の中を検索';
      input.autocomplete = 'off'; input.spellcheck = false;
      input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 300); });
      input.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { clearTimeout(timer); run(); input.blur(); } });
      $('searchSlot').appendChild(input);
      input.value = query;
    }
    if (!query) run();
    setTimeout(function () { input && input.focus(); }, 50);
  });
  $('searchResults').addEventListener('click', function (e) {
    var h = e.target.closest('.hit'); if (!h) return;
    App.goPage(+h.dataset.n);
    App.toolbar.closePops();
  });
  App.on('popClosed', function () {
    if (input && !$('searchPop').classList.contains('open')) {
      input.blur(); input.remove(); input = null;
    }
  });
})();
