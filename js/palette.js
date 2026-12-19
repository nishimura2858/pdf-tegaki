/* 道具の設定（色・太さ・図形・消しゴムの大きさ）
   - 浮かぶ丸いボタンはやめた（道具の切り替えは Apple Pencil のダブルタップ・スクイーズでできるので）
   - 使っている道具のボタン（上のバー・集中モードのバー）をもう一度タップすると、そのボタンのそばに開く
   - もう一度タップする・外をさわる（ペンで書き始めたときも）と閉じる
   - 太さは よく使う4つ（0.5 / 1.5 / 3.0 / 5.0）と「その他」の印。印を押すと、その下に小さなバーが出て、スライダーで 0.5〜30 を自由に選べる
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
  }
  function showWidth(w) {
    var preset = isPreset(w);
    document.querySelectorAll('#palette [data-width]').forEach(function (x) { x.classList.toggle('on', Math.abs(+x.dataset.width - w) < 0.01); });
    other.classList.toggle('on', !preset);
    otherVal.textContent = preset ? 'その他' : fmt(w);
    other.style.setProperty('--d', Math.min(18, 2 + w * 1.8) + 'px');
    slider.style.setProperty('--t', toT(w));
    slider.setAttribute('aria-valuenow', fmt(w));
    $('wPopVal').textContent = fmt(w);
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

  // 置き場所: いつも紙の上の真ん中（押したボタンの位置にはよらない）
  //  - 道具のバーが上にあるとき: バーのすぐ下の真ん中
  //  - 横向きでバーが左に縦に並んでいるとき: バーより右の、いちばん上の真ん中
  //  - 集中モード: 画面のいちばん上の真ん中（小さなバーが上にあれば、その下）
  // 画面の上の、時計などが出る部分の高さ（env() は JS から直接読めないので、見えない箱で測る）
  var probe = null;
  function safeTop() {
    if (!probe) {
      probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
      document.body.appendChild(probe);
    }
    return probe.offsetHeight || 0;
  }
  function place() {
    if (!anchor) return;
    var w = pal.offsetWidth, h = pal.offsetHeight;
    var W = window.innerWidth, H = window.innerHeight, x0 = 0, y = 10;
    var sat = safeTop();
    if (document.body.classList.contains('focus')) {
      y = 10 + sat;
      var fr = document.getElementById('focusBar').getBoundingClientRect();
      if (fr.height && fr.top < y + h && fr.bottom > 0 && fr.width > fr.height) y = Math.max(y, fr.bottom + 10);
    } else {
      var hr = document.querySelector('header').getBoundingClientRect();
      if (hr.height > hr.width * 2) { x0 = hr.right; y = 10 + sat; } // 左に縦のバー
      else y = hr.bottom + 10;
    }
    var x = x0 + (W - x0) / 2 - w / 2;
    x = Math.max(x0 + 8, Math.min(W - w - 8, x));
    y = Math.max(8, Math.min(H - h - 8, y));
    // スライダーのバーは、ふつうは設定の下に。下に入りきらないときは上に出す
    pal.classList.toggle('wp-up', y + h + 70 > H);
    pal.style.left = Math.round(x) + 'px'; pal.style.top = Math.round(y) + 'px';
  }
  function open(b) {
    anchor = b;
    setExpanded(false); // スライダーのバーは、「その他」の印を押したときだけ出す
    syncWidth();
    pal.classList.add('open');
    place();
  }
  function close() {
    if (!pal.classList.contains('open')) return;
    pal.classList.remove('open');
    setExpanded(false);
    anchor = null;
  }
  function toggle(b) {
    if (pal.classList.contains('open') && anchor === b) close();
    else open(b);
  }
  function isOpen() { return pal.classList.contains('open'); }

  // 外をさわったら（ペンでも指でも、紙でもバーでも）閉じる。さわった所の動き（書く・スクロールなど）はそのまま
  // 道具のボタンをさわったときは、ボタンのほうで開け閉めを決める（使っている道具なら閉じる、別の道具なら持ちかえて閉じる）
  function outside(e) {
    if (!isOpen()) return;
    var t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
    if (!t || pal.contains(t)) return;
    if (t.closest('button[data-tool]')) return; // （<html> にも data-tool が付いているので、ボタンに限る）
    close();
  }
  // 念のため、ポインターとタッチの両方で見張る（iPadで片方しか届かないときがあっても閉じるように）
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('touchstart', outside, { capture: true, passive: true });
  window.addEventListener('mousedown', outside, true);
  // 紙をスクロール・ページをめくったときも閉じる
  var stageEl = document.getElementById('stage');
  if (stageEl) stageEl.addEventListener('scroll', function () { if (isOpen() && !sd) close(); }, { passive: true });
  App.on('page', close);
  App.on('inkdown', close); // 紙にさわったら（ペンでも指でも）必ず閉じる
  pal.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });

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
