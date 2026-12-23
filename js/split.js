/* 「その他」の「2画面で開く」／（2画面のときは）「1画面に戻す」。2画面のしくみは split.html */
(function () {
  'use strict';
  var App = window.App, btn = document.getElementById('splitBtn');
  if (window.Pane) {
    btn.firstChild.textContent = '1画面に戻す';
    btn.querySelector('small').textContent = 'こちら側のPDFだけを残します';
  }
  btn.addEventListener('click', function () {
    App.toolbar.closePops();
    if (window.Pane) { Pane.exit(); return; }
    App.flushSave(); Strokes.journal();
    try { sessionStorage.setItem('tegaki:split', JSON.stringify({ a: PdfOpen.docId(), b: null, r: 0.5 })); } catch (e) {}
    location.replace('split.html');
  });
})();
