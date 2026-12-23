/* 手書きデータのDrive同期
   - 書き込みを元のPDFそのものに反映する処理は pdf-write.js
   - 「ファイルから開く」で開いたPDFが対象（白紙は、この端末にだけ保存）
   - PDFとは、PDFの中身から作った識別子（SHA-256）で結びつける
   - この端末への保存はこれまでどおりすぐ行い、Driveへは書き終えて約10秒後と、アプリを閉じたときに送る
   - 開いたときにDrive側が新しければ読み込む。両方で書き換えていたら、どちらを残すか聞く
   この端末での同期の記録: localStorage「sync:<PDFの識別子>」= { fileId, version, md5, sum, dirty, dirtyAt }
   - sum: 最後に同期したときの、この端末の手書きの指紋。開いたときの手書きがこれと違えば、この端末への保存に
     失敗して古いまま残っているおそれがあるので、Driveの中身と見比べる（v103）
   - 別の端末で書き換えられたかは、中身の指紋（MD5）で比べる。Driveの version は、中身が同じでも
     Drive側の都合で増えることがあり、「別の端末でも書き換えられています」が誤って出ていた（2026-11-05） */
(function () {
  'use strict';
  var App = window.App;
  var btn = document.getElementById('syncBtn');
  var DELAY = 10000;
  var cur = null;        // 開いているPDF { pdfHash, name, key }
  var timer = null, busy = false, again = false, state = '';
  var folderP = null;

  function readMeta(id) { try { return JSON.parse(localStorage.getItem('sync:' + id)) || {}; } catch (e) { return {}; } }
  function writeMeta(id, m) { try { localStorage.setItem('sync:' + id, JSON.stringify(m)); } catch (e) {} }
  function keepBackup(id, json) { return Strokes.set('strokes:backup:' + id, json).catch(function (e) { console.error(e); }); }
  function sumOf(json) { return window.SparkMD5 ? SparkMD5.hash(json) : ''; }
  // 開いた直後: この端末の手書きが、最後に同期したものと違うか（変更ありの印があるときは、ふつうに書き足した分）
  function isStale(m) {
    if (!m.fileId) return false;
    if (!App.S.restored) return true; // 同期したはずの手書きが、この端末にない
    if (m.dirty || !(m.sum || m.md5)) return false;
    var s = sumOf(App.exportJson());
    return !!s && s !== (m.sum || m.md5);
  }

  function show(s, text) {
    var warn = s === 'login' || s === 'error' || s === 'relogin';
    // 注意が必要な状態に変わったときは、下のお知らせでも伝える（縦向きではボタンに文字が出ないため）
    if (warn && s !== state) App.setStatus(text);
    state = s;
    btn.hidden = false;
    document.getElementById('syncText').textContent = text;
    btn.title = text; btn.setAttribute('aria-label', text);
    btn.className = 'btn icon s-' + s;
    btn.classList.toggle('warn', s === 'login' || s === 'error' || s === 'relogin');
    App.dbg('Drive同期: ' + text);
  }
  function count(d) { var n = 0; for (var k in d.pages || {}) n += (d.pages[k] || []).length; return n; }
  function jsonName(pdfName) { return String(pdfName || 'PDF').replace(/\.pdf$/i, '') + '.strokes.json'; }
  function folder(token) {
    if (!folderP) folderP = Drive.ensureFolder(token).catch(function (e) { folderP = null; throw e; });
    return folderP;
  }
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(function () { timer = null; sync(); }, ms);
  }

  async function sync() {
    if (!cur) return;
    if (busy) { again = true; return; }
    clearTimeout(timer); timer = null;
    var c0 = cur;
    busy = true;
    var token = await GAuth.ensure(); // 切れていれば、画面を出さずに自動更新
    busy = false;
    if (c0 !== cur) { if (again) { again = false; schedule(500); } return; }
    if (!token) {
      // 更新用の鍵はあるのに更新できなかった（通信できないなど）→ あとで再試行
      if (GAuth.hasToken()) { show('error', 'Drive保存失敗・再試行'); return; }
      show('login', readMeta(cur.pdfHash).dirty ? 'Drive未保存・ログイン' : 'Driveにログイン');
      return;
    }
    busy = true;
    var c = cur;
    try {
      var m = readMeta(c.pdfHash);
      if (m.dirty) show('busy', 'Drive保存中…'); else show('busy', 'Drive確認中…');
      var remote = await Drive.findStrokes(c.pdfHash, token);
      if (c !== cur) return;
      var overwriteId = null;

      // Drive側が、この端末が最後に同期したときから変わっている（中身の指紋で比べる。
      // 指紋の記録がない古い記録は、同じファイルなら変わっていないとみなす）
      var remoteChanged = remote && (remote.id !== m.fileId || (!!m.md5 && !!remote.md5Checksum && remote.md5Checksum !== m.md5));
      if (remoteChanged || (remote && c.stale)) {
        var data = await Drive.getJson(remote.id, token);
        if (c !== cur) return;
        App.flushSave(); // 読み込んでいる間に書いた分も「変更あり」に数える
        if (!remoteChanged && App.sameAs(data)) { // 書き方の違いだけで、中身は同じだった
          c.stale = false; m = readMeta(c.pdfHash);
          m.sum = sumOf(App.exportJson()); writeMeta(c.pdfHash, m);
        }
      }
      if (remoteChanged || (remote && c.stale)) {
        var now = readMeta(c.pdfHash);
        var useRemote = true;
        if ((now.dirty || (c.stale && !remoteChanged)) && App.hasStrokes()) {
          useRemote = window.confirm(
            (remoteChanged ? '「' + c.name + '」の手書きが、別の端末でも書き換えられています。\n\n'
              : '「' + c.name + '」の手書きが、この端末とDriveで違っています。\n（書き込みの数: この端末 ' + count(App.exportData()) + '・Drive ' + count(data) + '）\n\n') +
            'OK：Driveの内容に置き換える\n' +
            'キャンセル：この端末の内容でDriveを上書きする\n\n' +
            '選ばなかった方は、この端末に控えとして残します。');
          if (c !== cur) return;
          await keepBackup(c.pdfHash, useRemote ? App.exportJson() : JSON.stringify(data));
        } else if (c.stale && App.hasStrokes()) await keepBackup(c.pdfHash, App.exportJson());
        if (c !== cur) return; // 控えを書いている間に、別のファイルを開いた
        if (useRemote) {
          if (!App.replaceData(data)) { again = true; return; } // 書いている最中なら、あとでやり直す
          writeMeta(c.pdfHash, { fileId: remote.id, version: remote.version, md5: remote.md5Checksum, sum: sumOf(App.exportJson()), dirty: false, dirtyAt: 0 });
          c.stale = false;
          App.setStatus('Driveの手書きを読み込みました');
          show('ok', 'Drive保存済み');
          return;
        }
        overwriteId = remote.id; c.stale = false;
      }

      var before = readMeta(c.pdfHash);
      var target = overwriteId || (remote && remote.id) || null;
      if (!before.dirty && !overwriteId && (target || !App.hasStrokes())) {
        if (remote && remote.md5Checksum && before.md5 !== remote.md5Checksum) { before.md5 = remote.md5Checksum; writeMeta(c.pdfHash, before); }
        show('ok', 'Drive保存済み'); return;
      }

      show('busy', 'Drive保存中…');
      var body = App.exportJson();
      var res;
      if (target) {
        try { res = await Drive.updateStrokes(target, body, token); }
        catch (e) { if (e.status !== 404) throw e; target = null; }
      }
      if (!target) res = await Drive.createStrokes(await folder(token), jsonName(c.name), c.pdfHash, body, token);
      // 送っている間にまた書いたら、もう一度送る
      var after = readMeta(c.pdfHash);
      var changed = after.dirtyAt !== before.dirtyAt;
      writeMeta(c.pdfHash, { fileId: res.id, version: res.version, md5: res.md5Checksum, sum: sumOf(body), dirty: changed, dirtyAt: after.dirtyAt || 0 });
      if (c !== cur) return;
      if (changed) { show('pending', 'Drive保存待ち'); schedule(DELAY); }
      else show('ok', 'Drive保存済み');
    } catch (e) {
      console.error(e);
      if (e.status === 401) { GAuth.invalidate(); show('login', 'Drive未保存・ログイン'); }
      else if (c === cur) show('error', 'Drive保存失敗・再試行');
    } finally {
      busy = false;
      if (again) { again = false; schedule(1500); }
    }
  }

  // この端末に保存されたとき（＝手書きが変わったとき）
  App.hooks.saved = function (key) {
    if (!cur || key !== cur.key) return;
    var m = readMeta(cur.pdfHash);
    m.dirty = true; m.dirtyAt = Date.now();
    writeMeta(cur.pdfHash, m);
    if (state !== 'login') show('pending', 'Drive保存待ち');
    if (!busy) schedule(DELAY); else again = true;
  };

  // ファイルを開いたとき
  App.hooks.opened = function (key, name) {
    clearTimeout(timer); timer = null;
    var mt = /^strokes:pdf:([0-9a-f]{64})$/.exec(key);
    if (!mt) {
      cur = null; state = '';
      // 書き込み入りPDFで元のPDFが手元にないとき: ログインすれば取り寄せて開き直せる
      if (window.PdfOpen && PdfOpen.needLogin()) show('relogin', 'Driveにログイン');
      else btn.hidden = true;
      return;
    }
    cur = { pdfHash: mt[1], name: name, key: key, stale: isStale(readMeta(mt[1])) };
    sync();
  };

  // アプリを閉じる・ほかのアプリに切り替えるときは、待たずに送る
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && cur && readMeta(cur.pdfHash).dirty) sync();
  });

  // 通信が戻ったら、Driveに送れていない分を送る
  window.addEventListener('online', function () {
    if (cur && readMeta(cur.pdfHash).dirty) schedule(1000);
  });

  // ボタン: ログインが必要ならログインしてから、それ以外はすぐ同期
  btn.addEventListener('click', function () {
    if (!cur && state === 'relogin') {
      GAuth.getToken('reopen').then(function () { PdfOpen.reopenLast(); }, function (e) {
        App.setStatus(PdfOpen.message(e && e.message));
      });
      return;
    }
    if (!cur) return;
    if (state === 'login' || !GAuth.hasToken()) {
      GAuth.getToken('sync').then(function () { sync(); }, function (e) {
        App.setStatus(PdfOpen.message(e && e.message));
      });
      return;
    }
    sync();
  });

  window.DriveSync = { sync: sync };
})();
