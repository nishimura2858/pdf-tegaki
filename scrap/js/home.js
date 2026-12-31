/* スクラップブックのアプリ: 一覧の画面（アプリを開くと最初に出る）
   - 読書ノート（../dokusho/）の部品をそのまま使い、本棚（library.js・homeset.js）の代わりに、このファイルを読みこむ
     そのため、ほかの部品から呼ばれる window.Library を、同じ形で用意する（open・opened・bare・forget・message など）
   - スクラップブックは、読書ノートで本を読みながら入れる。入れたページは Googleドライブを通して、このアプリに届く
     （iPadでは、ホーム画面のアプリごとに端末の保存場所が分かれているので、Driveが受け渡し役。sync.js の pullScraps・pushScraps）
   - 書き込み（ペン・マーカー・付箋）の、この端末への保存もここで受け持つ（library.js と同じ。Driveへの保存は sync.js） */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var home = $('home');
  var cur = null;        // 開いているスクラップブックの id
  var refreshing = false, lastRefresh = 0, seq = 0, opening = false;
  var PULL_EVERY = 30000; // 一覧に戻ったとき・アプリに戻ってきたとき、これより間があいていればDriveを見に行く

  var MESSAGES = {
    popup_failed_to_open: 'ログイン画面を開けませんでした（ポップアップがブロックされている可能性があります）',
    popup_closed: 'ログインが中断されました',
    access_denied: 'Googleへのアクセスが許可されませんでした',
    scope_denied: 'Driveへのアクセスが許可されていません。ログイン時にチェックを入れてください',
    state_mismatch: 'ログインの確認に失敗しました。もう一度お試しください',
    token_exchange_failed: 'ログインの仕上げに失敗しました。もう一度お試しください',
    not_configured: 'ログインサーバーの準備ができていません',
    invalid_grant: 'ログインの有効期限が切れました。もう一度お試しください'
  };
  function message(code) { return MESSAGES[code] || ('ログインできませんでした（' + (code || '不明なエラー') + '）'); }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function bare(name) { return String(name || '本').replace(/\.pdf$/i, ''); }
  function hhmm(at) { var d = new Date(at); return d.getHours() + ':' + ('0' + d.getMinutes()).slice(-2); }

  /* ---------- 書き込みを、この端末に保存する（library.js と同じ） ----------
     ふだんは IndexedDB へ。アプリを離れる瞬間の保存は、書き終わる前に止められることがあるので、
     念のため同じ内容を localStorage にも置いておき、次に開いたときに書き直す */
  var JDATA = 'dk:journal', JKEY2 = 'dk:journal:key';
  App.hooks.save = function (key, data) {
    if (document.hidden) { try { localStorage.setItem(JDATA, JSON.stringify(data)); localStorage.setItem(JKEY2, key); } catch (e) {} }
    Store.putAnn(key, data).then(function () {
      try { if (localStorage.getItem(JKEY2) === key) { localStorage.removeItem(JDATA); localStorage.removeItem(JKEY2); } } catch (e) {}
    }, function (e) {
      console.error(e);
      App.setStatus('この端末への保存に失敗しました（空きが足りない可能性があります）');
    });
  };
  async function restoreJournal() {
    try {
      var k = localStorage.getItem(JKEY2), j = localStorage.getItem(JDATA);
      if (k && j) await Store.putAnn(k, JSON.parse(j));
      localStorage.removeItem(JDATA); localStorage.removeItem(JKEY2);
    } catch (e) { console.error(e); }
  }

  /* ---------- 見ていたページを覚える ---------- */
  var posT = 0;
  function savePos() {
    clearTimeout(posT);
    if (!cur || !S.hasFile || S.key !== cur) return;
    Store.patchBook(cur, { last: S.page, lastAt: Date.now() }).catch(function (e) { console.error(e); });
  }
  App.on('page', function () { clearTimeout(posT); posT = setTimeout(savePos, 1200); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) savePos(); });
  window.addEventListener('pagehide', savePos);

  /* ---------- 一覧 ---------- */
  var MORE = '<svg viewBox="0 0 24 24"><circle cx="6.5" cy="12" r="1.5" class="fill"/><circle cx="12" cy="12" r="1.5" class="fill"/><circle cx="17.5" cy="12" r="1.5" class="fill"/></svg>';
  function count(b) { return b.pages != null ? b.pages : b.items ? b.items.length : 0; }
  function tile(b) {
    var cover = b.thumb ? '<img alt="" src="' + esc(b.thumb) + '">' : '<span class="t-ph">' + esc(bare(b.name).slice(0, 28)) + '</span>';
    return '<div class="tile scrap' + (b.id === cur ? ' on' : '') + '" data-book="' + esc(b.id) + '">' +
      '<button class="t-open" data-open="' + esc(b.id) + '">' +
      '<span class="t-thumb">' + cover + '</span>' +
      '<span class="t-name">' + esc(bare(b.name)) + '</span>' +
      '<span class="t-when">' + count(b) + 'ページ</span></button>' +
      '<button class="t-act" data-more="' + esc(b.id) + '" aria-label="メニュー">' + MORE + '</button></div>';
  }
  async function render() {
    var my = ++seq;
    var all = await Scrap.list();
    if (my !== seq) return; // あとから頼まれた描き直しがあれば、そちらに任せる
    all.sort(function (a, b) { return (b.lastAt || b.editedAt || b.addedAt || 0) - (a.lastAt || a.editedAt || a.addedAt || 0); });
    $('scrapGrid').innerHTML = all.map(tile).join('');
    renderDrive(all);
    $('homeClose').hidden = !S.hasFile;
    thumbs(all).catch(function (e) { console.error(e); });
  }
  function renderDrive(list) {
    var btn = $('driveBtn'), info = $('driveInfo'), empty = $('scrapEmpty');
    var logged = !!(window.GAuth && GAuth.hasToken());
    btn.disabled = refreshing;
    btn.textContent = refreshing ? '読み込み中…' : logged ? 'Driveから読み込む' : 'Googleドライブにログイン';
    info.textContent = logged && lastRefresh ? hhmm(lastRefresh) + ' に読み込み' : '';
    if (!list) return;
    empty.hidden = list.length > 0;
    empty.innerHTML = !logged
      ? '<b>Googleドライブにログイン</b>すると、読書ノートで作ったスクラップブックが、ここに並びます（読書ノートと同じGoogleアカウントでログインしてください）。'
      : 'まだスクラップブックがありません。<br>読書ノートで本を読んでいるときに、上の<b>はさみのボタン</b>でページを入れると、ここに並びます（「＋ 新しく作る」で、先に空のスクラップブックを作っておくこともできます）。';
  }

  /* 表紙の小さな絵（Driveから取りこんだスクラップブックには、まだない）: 1ページ目の絵から作る
     1ページ目の絵がこの端末になければ、Driveから取ってきて、この端末に取っておく */
  var thumbTried = {};
  async function thumbs(list) {
    var changed = false;
    for (var i = 0; i < list.length; i++) {
      var b = list[i], it = (b.items || [])[0];
      if (it) it = Source.pieces(it)[0]; // 1ページ目の、いちばん下の絵
      if (b.thumb || !it || thumbTried[b.id + ':' + it.id]) continue;
      thumbTried[b.id + ':' + it.id] = true;
      try {
        var pr = await Store.getPage(it.id);
        if ((!pr || !pr.data) && it.file && window.GAuth && GAuth.hasToken()) {
          var token = await GAuth.ensure(); if (!token) continue;
          var buf = await DriveX.getBytes(it.file, token);
          pr = { id: it.id, scrap: b.id, data: buf, w: it.w, h: it.h, at: it.at || Date.now() };
          await Store.putPage(pr);
        }
        if (!pr || !pr.data) continue;
        var t = await smallJpeg(new Blob([pr.data], { type: 'image/jpeg' }), it.box, 240);
        await Store.patchBook(b.id, function (r) { return r.thumb ? null : { thumb: t }; });
        changed = true;
      } catch (e) { console.error(e); }
    }
    if (changed) render().catch(function () {});
  }
  // 切り抜き（box）は、白い紙のその場所に置いて、紙ごと小さくする
  function smallJpeg(blob, box, w) {
    return new Promise(function (res, rej) {
      var u = URL.createObjectURL(blob), im = new Image();
      im.onload = function () {
        URL.revokeObjectURL(u);
        var c = document.createElement('canvas'), x = c.getContext('2d');
        if (box && box.w > 0 && box.h > 0) {
          var pw = im.naturalWidth / box.w, ph = im.naturalHeight / box.h, k = w / pw;
          c.width = w; c.height = Math.max(1, Math.round(ph * k));
          x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
          x.drawImage(im, box.x * c.width, box.y * c.height, box.w * c.width, box.h * c.height);
        } else {
          c.width = w; c.height = Math.max(1, Math.round(w * im.naturalHeight / (im.naturalWidth || w)));
          x.drawImage(im, 0, 0, c.width, c.height);
        }
        try { var d = c.toDataURL('image/jpeg', 0.75); c.width = c.height = 0; res(d); } catch (e) { rej(e); }
      };
      im.onerror = function () { URL.revokeObjectURL(u); rej(new Error('img')); };
      im.src = u;
    });
  }

  function show() {
    App.toolbar && App.toolbar.closePops();
    App.flushSave(); savePos();
    document.body.classList.add('home-on');
    home.hidden = false;
    render().catch(function (e) { console.error(e); });
    if (window.GAuth && GAuth.hasToken() && Date.now() - lastRefresh > PULL_EVERY) refresh(false);
  }
  function hide() {
    if (home.hidden) return;
    home.hidden = true;
    document.body.classList.remove('home-on');
    App.toolbar && App.toolbar.closePops();
  }
  App.on('open', hide);
  App.on('open', function () { $('bookTitle').textContent = bare(S.name); });
  App.on('close', function () { if (!S.hasFile) cur = null; });

  /* ---------- Driveから読み込む（読書ノートで入れたページを取りこむ） ---------- */
  async function refresh(ask) {
    if (refreshing || !window.GAuth || !window.Sync) return;
    var token = null;
    try { token = ask ? await GAuth.getToken('home') : await GAuth.ensure(); }
    catch (e) { App.setStatus(message(e && e.message)); return; }
    if (!token) { renderDrive(); return; }
    refreshing = true; renderDrive();
    try {
      await Sync.pullScraps(token);
      lastRefresh = Date.now();
    } catch (e) {
      console.error(e);
      if (e.status === 401) { GAuth.invalidate(); App.setStatus('ログインが切れました。「Googleドライブにログイン」を押してください'); }
      else App.setStatus('Driveから読み込めませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      refreshing = false;
      render().catch(function (e) { console.error(e); });
    }
  }
  // ほかのアプリ（読書ノート）から戻ってきたら、入れたページを取りにいく
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || home.hidden) return;
    if (window.GAuth && GAuth.hasToken() && Date.now() - lastRefresh > PULL_EVERY) refresh(false);
  });

  /* ---------- 開く ---------- */
  async function open(id, at) {
    if (opening) return false;
    var b = await Store.getBook(id);
    if (!b || b.kind !== 'scrap') { App.setStatus('このスクラップブックは、見つかりませんでした'); return false; }
    if (id === cur && S.hasFile && S.key === id) { hide(); if (at) App.goPage(at); return true; }
    opening = true;
    try { return await Scrap.open(id, at); }
    catch (e) { console.error(e); App.setStatus('このスクラップブックを開けませんでした'); return false; }
    finally { opening = false; }
  }
  // 開いたあとの後始末（scrap.js から呼ばれる）
  function opened(id, pages, hadThumb) {
    cur = id; hide();
    Store.patchBook(id, { lastAt: Date.now(), pages: pages }).catch(function (e) { console.error(e); });
    if (!hadThumb) setTimeout(async function () {
      try {
        if (cur !== id || !S.hasFile || S.key !== id) return;
        var c = document.createElement('canvas');
        await App.renderThumb(c, 1, 120);
        var t = c.toDataURL('image/jpeg', 0.75); c.width = c.height = 0;
        await Store.patchBook(id, { thumb: t });
      } catch (e) { console.error(e); }
    }, 1500);
  }

  /* ---------- メニュー（スクラップブックの「…」） ---------- */
  var menu = $('homeMenu');
  async function bookMenu(anchor, id) {
    var b = await Store.getBook(id); if (!b) return;
    var items = [{ head: bare(b.name) },
      { label: '名前を変える', run: function () { return Scrap.rename(id); } },
      { label: 'PDFにして共有', run: function () { return Scrap.share(id); } },
      { label: 'スクラップブックを削除', danger: true, run: function () { return Scrap.remove(id); } }];
    menu.innerHTML = items.map(function (it, i) {
      return it.head ? '<div class="mhead">' + esc(it.head) + '</div>'
        : '<button class="item' + (it.danger ? ' danger' : '') + '" data-i="' + i + '">' + esc(it.label) + '</button>';
    }).join('');
    menu.onclick = function (e) {
      var x = e.target.closest('[data-i]'); if (!x) return;
      App.toolbar.closePops();
      Promise.resolve(items[+x.dataset.i].run()).then(render).catch(function (err) { console.error(err); });
    };
    App.toolbar.showPop(menu, anchor);
  }

  home.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var d = b.dataset;
    if (d.open) { open(d.open); return; }
    if (d.more) { bookMenu(b, d.more); return; }
    switch (b.id) {
      case 'homeClose': hide(); break;
      case 'driveBtn': refresh(true); break;
      case 'newScrap': Promise.resolve(Scrap.create()).then(render); break;
    }
  });
  $('openBtn').addEventListener('click', show);

  // 起動時: ログインから戻ってきたときは結果を伝える。新しい版に切りかえて読み直したときは、見ていたスクラップブックを開き直す
  (async function () {
    await restoreJournal();
    var r = window.GAuth ? await GAuth.consumeRedirect() : null;
    if (r) GAuth.takeAfter();
    await render().catch(function (e) { console.error(e); });
    if (r && r.error) App.setStatus(message(r.error));
    else if (r) App.setStatus('Googleドライブにログインしました');
    var again = null;
    try { again = sessionStorage.getItem('dk:reopen'); sessionStorage.removeItem('dk:reopen'); } catch (e) {}
    if (again) open(again);
    if (window.GAuth && GAuth.hasToken()) refresh(false);
  })();

  window.Library = {
    goShelf: function () {},
    show: show, hide: hide, render: render, open: open, opened: opened, refresh: refresh,
    current: function () { return cur; }, bare: bare, message: message,
    forget: function (id) { if (cur === id) cur = null; }
  };
})();
