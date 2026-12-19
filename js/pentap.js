/* Apple Pencil でも、ボタン（道具のバー・設定・メニューなど）を押せるようにする
   - iPad の Safari では、ペンでボタンをたたいても「クリック」が届かないことがある
     （ペンは指より細かく動きを拾うので、ほんの少し動いただけで「たたいた」と見なされない、など）
   - そこで、ペンを置いて・ほとんど動かさずに・同じボタンの上で離したら、こちらでそのボタンを押す
   - そのあとに本来のクリックが遅れて届いたときは、二重に押さないように捨てる
   - 手書きの紙（ボタンではない所）には何もしない */
(function () {
  'use strict';
  var SEL = 'button, summary, label, a[href], [role="button"]';
  var down = null, eat = null;

  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType !== 'pen') { down = null; return; }
    var el = e.target.closest && e.target.closest(SEL);
    down = el ? { id: e.pointerId, el: el, x: e.clientX, y: e.clientY, t: performance.now() } : null;
  }, true);

  document.addEventListener('pointerup', function (e) {
    if (!down || e.pointerId !== down.id) return;
    var d = down; down = null;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 8 || performance.now() - d.t > 900) return; // 滑らせたとき（slide.js が受け持つ）・長押し
    if (d.el.disabled || !d.el.isConnected) return;
    var under = document.elementFromPoint(e.clientX, e.clientY);
    if (under && !d.el.contains(under) && under !== d.el) return; // ボタンの外で離した
    eat = { el: d.el, t: performance.now() };
    d.el.click();
  }, true);

  document.addEventListener('pointercancel', function (e) { if (down && e.pointerId === down.id) down = null; }, true);

  // こちらで押したあとに届く、本来のクリックは捨てる
  window.addEventListener('click', function (e) {
    if (!eat || !e.isTrusted) return;
    if (performance.now() - eat.t > 700) { eat = null; return; }
    if (eat.el === e.target || eat.el.contains(e.target)) { eat = null; e.stopPropagation(); e.preventDefault(); }
  }, true);
})();
