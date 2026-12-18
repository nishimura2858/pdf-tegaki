/* 道具の設定（色・太さ・図形・消しゴムの大きさ・元に戻す）
   - 浮かぶ丸いボタンはやめた（道具の切り替えは Apple Pencil のダブルタップ・スクイーズでできるので）
   - 使っている道具のボタン（上のバー・集中モードのバー）をもう一度タップすると、そのボタンのそばに開く
   - もう一度タップする・外をさわる（ペンで書き始めたときも）と閉じる
   - 太さはスライダーで自由に変えられる（細いほうを細かく動かせるように、目盛りは指数で並べる）
   色・太さの切り替えそのものは toolbar.js が担当 */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var pal = document.getElementById('palette');
  var anchor = null;

  // 太さ: スライダー 0〜1000 ⇔ 0.5〜30（指数）
  var WMIN = 0.5, WMAX = 30, RMAX = 1000;
  function toWidth(r) { return Math.round(WMIN * Math.pow(WMAX / WMIN, r / RMAX) * 10) / 10; }
  function toRange(w) { return Math.round(Math.log(Math.max(WMIN, Math.min(WMAX, w)) / WMIN) / Math.log(WMAX / WMIN) * RMAX); }
  var range = document.getElementById('widthRange'), out = document.getElementById('widthVal');
  function showWidth(w) {
    out.textContent = w < 10 ? w.toFixed(1) : String(Math.round(w));
    // 見本の丸: 実際の太さに近い大きさ（大きすぎると枠からはみ出るので 26px まで）
    pal.style.setProperty('--wd', Math.max(2, Math.min(26, w * 1.6)) + 'px');
  }
  function syncWidth() {
    if (document.activeElement !== range) range.value = toRange(S.width);
    showWidth(S.width);
  }
  range.addEventListener('input', function () {
    var w = toWidth(+range.value);
    showWidth(w);
    App.toolbar.setWidth(w);
  });
  range.addEventListener('change', function () { range.blur(); });

  function place() {
    if (!anchor) return;
    var r = anchor.getBoundingClientRect(), w = pal.offsetWidth, h = pal.offsetHeight;
    var W = window.innerWidth, H = window.innerHeight, x, y;
    var bar = anchor.closest('.topbar, #focusBar');
    var vert = bar && bar.offsetHeight > bar.offsetWidth * 1.5;
    if (vert) {
      // 縦に並んだバー: 入りきる側（ふつうは右）に、ボタンの高さに合わせて出す
      x = r.right + 12 + w <= W - 8 ? r.right + 12 : r.left - 12 - w;
      y = r.top + r.height / 2 - h / 2;
    } else {
      x = r.left + r.width / 2 - w / 2;
      y = r.bottom + 12 + h <= H - 8 ? r.bottom + 12 : r.top - 12 - h;
    }
    x = Math.max(8, Math.min(W - w - 8, x));
    y = Math.max(8, Math.min(H - h - 8, y));
    pal.style.left = Math.round(x) + 'px'; pal.style.top = Math.round(y) + 'px';
  }
  function open(b) {
    anchor = b;
    syncWidth();
    pal.classList.add('open');
    place();
  }
  function close() {
    if (!pal.classList.contains('open')) return;
    pal.classList.remove('open');
    anchor = null;
  }
  function toggle(b) {
    if (pal.classList.contains('open') && anchor === b) close();
    else open(b);
  }
  function isOpen() { return pal.classList.contains('open'); }

  // 外をさわったら（ペンでも指でも）閉じる。さわった所の動き（書く・スクロールなど）はそのまま
  // 道具のボタンをさわったときは、ボタンのほうで開け閉めを決める
  document.addEventListener('pointerdown', function (e) {
    if (!isOpen() || pal.contains(e.target)) return;
    if (e.target.closest && e.target.closest('[data-tool]')) return;
    close();
  }, true);
  // スライダーを動かしている間に、画面がスクロールしないように
  pal.addEventListener('touchmove', function (e) { if (e.target !== range && e.cancelable) e.preventDefault(); }, { passive: false });

  // 元に戻す・やり直す: 上のバーのボタンと同じ動き・同じ押せる／押せない状態（集中モードでも使えるように）
  [['undo', 'palUndo'], ['redo', 'palRedo']].forEach(function (ids) {
    var src = document.getElementById(ids[0]), b = document.getElementById(ids[1]);
    b.addEventListener('click', function () { src.click(); });
    function syncDis() { b.disabled = src.disabled; }
    new MutationObserver(syncDis).observe(src, { attributes: true, attributeFilter: ['disabled'] });
    syncDis();
  });

  // 道具が変わったら（Apple Pencil での切り替えも）: 開いていれば、新しい道具のボタンのそばに移す
  App.on('tool', function () {
    if (!isOpen()) return;
    setTimeout(function () {
      var b = document.querySelector((document.body.classList.contains('focus') ? '#focusBar' : '.topbar') + ' [data-tool="' + S.tool + '"]');
      if (b && b.offsetWidth) { anchor = b; syncWidth(); place(); } else close();
    }, 0);
  });
  App.on('open', close);

  var rt = null;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(place, 150); });

  App.palette = { toggle: toggle, close: close, isOpen: isOpen, syncWidth: syncWidth };
})();
