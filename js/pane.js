/* 2画面（split.html）の片方として開かれているとき、外側のページとやりとりする入口（window.Pane）
   ふつうに1画面で開いているときは、window.Pane は null。app.js より先に読む */
(function () {
  'use strict';
  window.Pane = null;
  var m = /[?&]pane=(a|b)(&|$)/.exec(location.search), host = null;
  try { host = window.parent !== window && window.parent.Split; } catch (e) {}
  if (!m || !host) return;
  var side = m[1];
  document.documentElement.dataset.pane = side;
  window.Pane = {
    side: side,
    first: function () { return host.docOf(side); },          // 開いたときに出すPDF（なければ null）
    doc: function (id) { host.setDoc(side, id); },            // いま開いているPDFを知らせる（読み直しても同じものを出すため）
    claim: function (key) { return host.claim(side, key); },  // 反対側で同じPDFを開いていれば false
    active: function () { return host.active() === side; },   // 最後にさわったのがこちら側か（スクイーズ用）
    exit: function () { host.exit(side); },                   // こちら側だけを残して、1画面に戻す
    toLogin: function () { host.exit(side, true); }
  };
  document.addEventListener('pointerdown', function () { host.touch(side); }, true);
})();
