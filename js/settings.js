/* 設定（ホームの右上の歯車）
   - テンプレ（templates.js の画面を、消したり足したりできる形で開く）
   - 共用の白紙のノート（Googleドライブに置かないノート）
   - Googleドライブにつながっているか（つながっていなければログイン）
   - 横向きのとき見開きで開くか（オン・オフ。オフなら横向きでも1ページずつ。v106）
   - スクイーズで道具を切り替える（squeeze.js の画面を開く。v94）
   - 最新の版にする（新しい版がないか見に行く） */
(function () {
  'use strict';
  var App = window.App;
  var $ = function (id) { return document.getElementById(id); };
  var box = $('st');

  function ver() {
    var m = /[?&]v=(\d+)/.exec((document.querySelector('script[src*="js/app.js"]') || {}).src || '');
    return m ? m[1] : '?';
  }
  function markLogin() {
    $('stLoginTxt').textContent = window.GAuth && GAuth.hasToken()
      ? 'ログインしています（押すと、つながるか確かめます）'
      : 'ログインしていません（押すとログインします）';
  }
  function markTwoUp() {
    $('stTwoUp').classList.toggle('on', App.twoUp());
    $('stTwoUp').setAttribute('aria-checked', App.twoUp() ? 'true' : 'false');
  }
  function open() {
    markLogin(); markTwoUp();
    $('stVer').textContent = 'いまの版：' + ver() + '（押すと、新しい版がないか見に行きます）';
    box.classList.add('open');
  }
  function close() { box.classList.remove('open'); }

  box.addEventListener('click', function (e) {
    if (e.target === box) { close(); return; }
    var b = e.target.closest('button'); if (!b) return;
    switch (b.id) {
      case 'stClose': close(); break;
      case 'stTpl': Tpl.open('manage'); break;
      case 'stTwoUp': App.setTwoUp(!App.twoUp()); markTwoUp(); break;
      case 'stSq': if (window.Squeeze) Squeeze.open(); break;
      case 'stBlank': close(); App.blank(); break;
      case 'stLogin':
        if (!window.GAuth) break;
        if (!GAuth.hasToken()) { // タップの直後に（ページを離れるログインなら、戻ってくるとホームに出る）
          Promise.resolve(GAuth.getToken('settings')).then(function (t) { markLogin(); if (t) App.setStatus('Googleドライブにログインしました'); },
            function (err) { App.setStatus(PdfOpen.message(err && err.message)); });
          break;
        }
        $('stLoginTxt').textContent = '確かめています…';
        GAuth.ensure().then(function (t) {
          markLogin();
          App.setStatus(t ? 'Googleドライブにつながっています' : 'つながりませんでした。もう一度押すとログインし直します');
          if (!t) GAuth.invalidate();
        }, function () { markLogin(); App.setStatus('つながりませんでした。通信を確かめてください'); });
        break;
      case 'stUpdate':
        if (!('serviceWorker' in navigator)) { location.reload(); break; }
        $('stVer').textContent = '新しい版がないか見ています…';
        navigator.serviceWorker.getRegistration().then(function (reg) {
          if (!reg) { location.reload(); return; }
          return reg.update().then(function () {
            if (reg.installing || reg.waiting) {
              $('stVer').textContent = '新しい版を入れています。少し待つと切り替わります';
            } else {
              $('stVer').textContent = 'いまの版：' + ver() + '（これが最新です）';
            }
          });
        }).catch(function () { $('stVer').textContent = '見に行けませんでした。通信を確かめてください'; });
        break;
    }
  });
  $('homeGear').addEventListener('click', open);

  window.Settings = { open: open, close: close };
})();
