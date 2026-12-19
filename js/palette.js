/* 道具の設定（色・太さ・図形・消しゴムの大きさ）
   - 浮かぶ丸いボタンはやめた（道具の切り替えは Apple Pencil のダブルタップ・スクイーズでできるので）
   - 使っている道具のボタン（上のバー・集中モードのバー）をもう一度タップすると、そのボタンのそばに開く
   - もう一度タップする・外をさわる（ペンで書き始めたときも）と閉じる
   - 太さは よく使う4つ（0.5 / 1.5 / 3.0 / 5.0）と「その他」。「その他」を押すとスライダーが出て、0.5〜30 を自由に選べる
     （スライダーは自前。ペンでも指でも、さわった所へすぐ動く。細いほうを細かく動かせるように目盛りは指数）
   色・太さの切り替えそのものは toolbar.js が担当 */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var pal = $('palette');
  var anchor = null;

  var PRESETS = [0.5, 1.5, 3, 5];
  var WMIN = 0.5, WMAX = 30;
  function toWidth(t) { return Math.round(WMIN * Math.pow(WMAX / WMIN, t) * 10) / 10; }
  function toT(w) { return Math.log(Math.max(WMIN, Math.min(WMAX, w)) / WMIN) / Math.log(WMAX / WMIN); }
  function fmt(w) { return w < 10 ? w.toFixed(1) : String(Math.round(w)); }
  function isPreset(w) { return PRESETS.some(function (p) { return Math.abs(p - w) < 0.01; }); }

  var slider = $('wSlider'), other = $('widthOther'), otherVal = $('widthOtherVal');
  var expanded = false;
  function setExpanded(v) {
    expanded = v;
    pal.classList.toggle('w-more', v);
    other.setAttribute('aria-expanded', String(v));
    place();
  }
  function showWidth(w) {
    var preset = isPreset(w);
    document.querySelectorAll('#palette [data-width]').forEach(function (x) { x.classList.toggle('on', Math.abs(+x.dataset.width - w) < 0.01); });
    other.classList.toggle('on', !preset || expanded);
    otherVal.textContent = preset ? 'その他' : fmt(w);
    other.style.setProperty('--d', Math.max(2, Math.min(18, w * 1.6)) + 'px');
    slider.style.setProperty('--t', toT(w));
    slider.setAttribute('aria-valuenow', fmt(w));
  }
  function syncWidth() { showWidth(S.width); }

  other.addEventListener('click', function () { setExpanded(!expanded); syncWidth(); });

  // スライダー: さわった所へ動かし、そのまま滑らせて選ぶ
  var sd = null;
  function slideTo(e) {
    var r = slider.getBoundingClientRect(), pad = 13;
    var t = Math.max(0, Math.min(1, (e.clientX - r.left - pad) / Math.max(1, r.width - pad * 2)));
    var w = toWidth(t);
    App.toolbar.setWidth(w);
    showWidth(w);
    slider.style.setProperty('--t', t); // 指の位置にぴったり（丸めた太さに引っぱられないように）
  }
  slider.addEventListener('pointerdown', function (e) {
    e.preventDefault(); e.stopPropagation();
    sd = e.pointerId;
    try { slider.setPointerCapture(e.pointerId); } catch (er) {}
    slider.classList.add('drag');
    slideTo(e);
  });
  slider.addEventListener('pointermove', function (e) { if (sd === e.pointerId) slideTo(e); });
  function sEnd(e) {
    if (sd !== e.pointerId) return;
    sd = null; slider.classList.remove('drag'); syncWidth();
  }
  slider.addEventListener('pointerup', sEnd);
  slider.addEventListener('pointercancel', sEnd);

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
    // いま「その他」の太さを使っているときは、最初からスライダーを出しておく
    expanded = !!penTool() && !isPreset(S.width);
    pal.classList.toggle('w-more', expanded);
    syncWidth();
    pal.classList.add('open');
    place();
  }
  function penTool() { return /^(pen|pencil|highlighter)$/.test(S.tool); }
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
  pal.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

  // 道具が変わったら（Apple Pencil での切り替えも）: 開いていれば、新しい道具のボタンのそばに移す
  App.on('tool', function () {
    if (!isOpen()) return;
    setTimeout(function () {
      var b = document.querySelector((document.body.classList.contains('focus') ? '#focusBar' : '.topbar') + ' [data-tool="' + S.tool + '"]');
      if (b && b.offsetWidth) { open(b); } else close();
    }, 0);
  });
  App.on('open', close);

  var rt = null;
  window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(place, 150); });

  App.palette = { toggle: toggle, close: close, isOpen: isOpen, syncWidth: syncWidth };
})();
