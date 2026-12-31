/* スクラップブックに入れる（v107）: いまのページ、またはその一部を、スクラップブックのアプリ（scrap/）の1冊に写す
   - 使い方は読書ノートのはさみのボタンと同じ。見る・並べ替える・PDFにするのは、スクラップブックのアプリで行う
   - コピー型: 入れた時点のページの絵（JPEG。貼った画像も入る）と、ペンの書き込み（線のまま）を写す
   - iPadではアプリごとに保存場所が分かれているので、受け渡しはGoogleドライブ（読書ノートと同じ場所・同じ形）
       まず、この端末の「送る箱」（IndexedDB「tegaki-scrap」の queue）に入れて、すぐ Drive へ送る。
       ログインしていない・電波がないときは箱に残り、次につながったときに送る
   - 送り方: Drive の scrap.json をそのつど読み、最後に足して書き戻す（同じページは id で見分けるので、二重に入らない）
   - Drive の部品（DriveX）は ../dokusho/js/drive.js をそのまま使う */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var PX = 2000; // 写すページの絵の、長い辺の大きさ
  var menu = $('scrapMenu'), sel = [], adding = false;

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function r4(v) { return Math.round(v * 1e4) / 1e4; }
  function rid(p) { return p + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function bare(n) { return String(n || 'ノート').replace(/\.pdf$/i, ''); }

  /* ---------- この端末の保存場所 ----------
     books: スクラップブックの一覧の控え { id, name, pages, md5, at, fresh（まだDriveにない） }
     queue: まだ送っていないページ { id, sid, at, item, strokes, data(JPEG), file（絵は送り終えた） } */
  var dbP = null;
  function open() {
    if (!dbP) dbP = new Promise(function (resolve, reject) {
      var r = indexedDB.open('tegaki-scrap', 1);
      r.onupgradeneeded = function () {
        r.result.createObjectStore('books', { keyPath: 'id' });
        r.result.createObjectStore('queue', { keyPath: 'id' });
      };
      r.onsuccess = function () {
        var d = r.result;
        d.onversionchange = function () { d.close(); dbP = null; };
        d.onclose = function () { dbP = null; };
        resolve(d);
      };
      r.onerror = function () { reject(r.error); };
    }).catch(function (e) { dbP = null; throw e; });
    return dbP;
  }
  function once(store, mode, fn) {
    return open().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(store, mode), q = fn(t.objectStore(store)), out;
        if (q) q.onsuccess = function () { out = q.result; };
        t.oncomplete = function () { resolve(out); };
        t.onerror = t.onabort = function () { reject(t.error || new Error('idb')); };
      });
    });
  }
  // iPadでは、裏に回っている間に接続が切れることがあるので、1回はつなぎ直す
  function tx(store, mode, fn) { return once(store, mode, fn).catch(function () { dbP = null; return once(store, mode, fn); }); }
  function all(store) { return tx(store, 'readonly', function (s) { return s.getAll(); }).then(function (l) { return l || []; }); }
  function get(store, id) { return tx(store, 'readonly', function (s) { return s.get(id); }); }
  function put(store, v) { return tx(store, 'readwrite', function (s) { s.put(v); }); }
  function del(store, id) { return tx(store, 'readwrite', function (s) { s.delete(id); }); }

  // 一覧（最近使った順）。まだ送っていないページも数に入れる
  async function list() {
    var bs = await all('books'), q = await all('queue'), n = {};
    q.forEach(function (x) { n[x.sid] = (n[x.sid] || 0) + 1; });
    return bs.map(function (b) { return { id: b.id, name: b.name, at: b.at || 0, pages: (b.pages || 0) + (n[b.id] || 0) }; })
      .sort(function (a, b) { return b.at - a.at; });
  }
  async function create() {
    var name = window.prompt('新しいスクラップブックの名前（例: 音読指導）', '');
    name = name && name.trim().slice(0, 60);
    if (!name) return null;
    var id = rid('s:');
    await put('books', { id: id, name: name, pages: 0, at: Date.now(), fresh: true });
    return id;
  }

  /* ---------- Drive ---------- */
  // Driveにあるスクラップブックの一覧を取りこむ（変わったものだけ中身を読む）
  var pullAt = 0, pullP = null;
  function pull() {
    if (!pullP) pullP = (async function () {
      var token = await GAuth.ensure(); if (!token) return false;
      var remote = await DriveX.listScraps(token), seen = {};
      for (var i = 0; i < remote.length; i++) {
        var r = remote[i], b = await get('books', r.scrap);
        if (!r.manifest) continue;
        seen[r.scrap] = true;
        if (b && !b.fresh && b.md5 === r.manifest.md5Checksum) continue;
        var m = await DriveX.getJson(r.manifest.id, token);
        if (!m || !Array.isArray(m.items)) continue;
        await put('books', { id: r.scrap, name: m.name || r.name, pages: m.items.length, md5: r.manifest.md5Checksum,
          at: Math.max(b && b.at || 0, +m.editedAt || 0) });
      }
      // Driveから消えたもの（スクラップブックのアプリで削除した）は外す。送っていないページがあれば残す
      var q = await all('queue'), bs = await all('books');
      for (var k = 0; k < bs.length; k++) {
        var x = bs[k];
        if (!seen[x.id] && !x.fresh && !q.some(function (y) { return y.sid === x.id; })) await del('books', x.id);
      }
      pullAt = Date.now();
      return true;
    })().finally(function () { pullP = null; });
    return pullP;
  }

  function pageName(it, i) {
    return ('00' + (i + 1)).slice(-3) + ' ' + String(it.from.name).replace(/[\\/:*?"<>|]/g, ' ').slice(0, 40) + ' p' + it.from.page + '.jpg';
  }
  async function sendBook(sid, qs, token) {
    var b = (await get('books', sid)) || { id: sid, name: 'スクラップブック', at: Date.now() };
    var folder = (await DriveX.scrapFolder(sid, b.name, token)).id;
    var man = await DriveX.findManifest(sid, token), base = 0;
    if (man) {
      var m0 = await DriveX.getJson(man.id, token);
      if (!m0 || !Array.isArray(m0.items)) throw new Error('bad_manifest'); // 読めないものに上書きしない
      base = m0.items.length;
    }
    // 先にページの絵を送る（送るたびに覚えて、途中で止まっても続きから送れるように）
    for (var i = 0; i < qs.length; i++) {
      var q = qs[i];
      if (q.file) continue;
      q.file = (await DriveX.uploadPage(folder, pageName(q.item, base + i), q.id, q.data, token)).id;
      await put('queue', q);
    }
    // 並びと書き込み: 書き戻す直前に読み直して、最後に足す
    var m = man ? await DriveX.getJson(man.id, token) : { version: 1, id: sid, name: b.name, items: [], ann: { pages: {}, notes: {} } };
    if (!m || !Array.isArray(m.items)) throw new Error('bad_manifest');
    var ann = m.ann && typeof m.ann === 'object' ? m.ann : (m.ann = {}), have = {};
    if (!ann.pages) ann.pages = {};
    if (!ann.notes) ann.notes = {};
    m.items.forEach(function (x) { have[x.id] = true; });
    qs.forEach(function (x) {
      if (have[x.id]) return; // 前に送り終えていた
      m.items.push(Object.assign({}, x.item, { file: x.file }));
      var n = m.items.length;
      delete ann.pages[n]; delete ann.notes[n];
      if (x.strokes.length) ann.pages[n] = x.strokes;
    });
    m.editedAt = m.savedAt = Date.now();
    var body = JSON.stringify(m);
    var res = man ? await DriveX.updateFile(man.id, 'application/json; charset=UTF-8', body, token)
      : await DriveX.createManifest(folder, sid, body, token);
    await put('books', { id: sid, name: m.name || b.name, pages: m.items.length, md5: res.md5Checksum, at: Date.now() });
    for (var k = 0; k < qs.length; k++) await del('queue', qs[k].id);
  }

  var timer = 0, chain = Promise.resolve();
  // 送る箱の中身を送る。戻り値: 'ok'（全部送れた・空だった）/ 'login' / 'error'
  // （送っている最中に呼ばれたら、終わってからもう一度送る）
  function flush() { clearTimeout(timer); timer = 0; return (chain = chain.then(send)); }
  async function send() {
    try {
      if (!(await all('queue')).length) return 'ok';
      var token = await GAuth.ensure();
      if (!token) return GAuth.hasToken() ? 'error' : 'login';
      var work = async function () { // 2画面で両側が同時に送らないように、1つずつ
        var by = {};
        (await all('queue')).sort(function (a, b) { return a.at - b.at; }).forEach(function (x) { (by[x.sid] = by[x.sid] || []).push(x); });
        for (var sid in by) await sendBook(sid, by[sid], token);
      };
      if (navigator.locks) await navigator.locks.request('tegaki-scrap', work); else await work();
      return 'ok';
    } catch (e) {
      console.error(e);
      if (e.status === 401) { GAuth.invalidate(); return 'login'; }
      return 'error';
    }
  }
  function soon(ms) { clearTimeout(timer); timer = setTimeout(function () { timer = 0; flush(); }, ms); }

  /* ---------- 切り抜き（読書ノートの scrap.js と同じ計算） ----------
     cut: ページの中の四角（割合 { x, y, w, h }）。同じ大きさの白い紙のまん中（box）に、元の大きさのまま貼る。
     書き込みは四角の中だけを、貼った所へ移す */
  function mapPt(p, a, b) { return [r4((p[0] - a.x) / a.w * b.w + b.x), r4((p[1] - a.y) / a.h * b.h + b.y), p[2]]; }
  function clipSeg(a, b, r) {
    var dx = b[0] - a[0], dy = b[1] - a[1], t0 = 0, t1 = 1;
    var p = [-dx, dx, -dy, dy], q = [a[0] - r.x, r.x + r.w - a[0], a[1] - r.y, r.y + r.h - a[1]];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return null; continue; }
      var t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [t0, t1];
  }
  function lerp(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2]]; }
  function clipPts(pts, r) {
    if (pts.length === 1) { var q = pts[0]; return q[0] >= r.x && q[0] <= r.x + r.w && q[1] >= r.y && q[1] <= r.y + r.h ? [[q]] : []; }
    var runs = [], cur = null;
    for (var i = 1; i < pts.length; i++) {
      var c = clipSeg(pts[i - 1], pts[i], r);
      if (!c) { if (cur) { runs.push(cur); cur = null; } continue; }
      var A = lerp(pts[i - 1], pts[i], c[0]), B = lerp(pts[i - 1], pts[i], c[1]);
      if (!cur || c[0] > 0) { if (cur) runs.push(cur); cur = [A]; }
      cur.push(B);
      if (c[1] < 1) { runs.push(cur); cur = null; }
    }
    if (cur) runs.push(cur);
    return runs;
  }
  // ページの書き込みを写す（画像はページの絵に入れてあるので除く。cut があれば中だけを box へ）
  function copyStrokes(list, cut, box) {
    var out = [];
    list.forEach(function (s) {
      if (!s || s.tool === 'image' || !Array.isArray(s.points) || !s.points.length) return;
      (cut ? clipPts(s.points, cut) : [s.points]).forEach(function (run) {
        var y = clone(s); delete y.link;
        y.points = cut ? run.map(function (p) { return mapPt(p, cut, box); }) : clone(run);
        out.push(y);
      });
    });
    return out;
  }
  function cutCanvas(src, r) {
    var sx = Math.round(r.x * src.width), sy = Math.round(r.y * src.height);
    var sw = Math.max(1, Math.round(r.w * src.width)), sh = Math.max(1, Math.round(r.h * src.height));
    var k = Math.min(1, PX / Math.max(sw, sh)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }
  function jpeg(c) {
    return new Promise(function (resolve, reject) { c.toBlob(function (b) { b ? resolve(b.arrayBuffer()) : reject(new Error('jpeg')); }, 'image/jpeg', 0.85); });
  }

  /* ---------- ページを入れる ---------- */
  // 開いているPDFの、Driveのファイルのid（スクラップブックのアプリで「元のPDFを開く」に使う）。
  // 分からない・電波がないときは空（そのときは、開くときに名前で探す）。5秒で切り上げる
  function sourceFile() {
    if (!S.pdf || !window.PdfWrite || !GAuth.hasToken()) return Promise.resolve('');
    return Promise.race([
      GAuth.ensure().then(function (t) { return t ? PdfWrite.driveFile(t) : null; }).then(function (f) { return f ? f.id : ''; }).catch(function () { return ''; }),
      new Promise(function (r) { setTimeout(function () { r(''); }, 5000); })
    ]);
  }
  async function add(sid, pages, cut) {
    if (adding || !S.hasFile || !pages.length) return;
    adding = true;
    var done = false, name = '', where = '';
    try {
      var b = await get('books', sid); if (!b) return;
      name = b.name;
      var key = S.key, src = bare(S.name);
      App.setStatus(cut ? '切り抜いています…' : 'スクラップブックに入れています…');
      var recs = [], pdf = sourceFile();
      for (var i = 0; i < pages.length; i++) {
        var n = pages[i], ink = clone(S.strokes[n] || []);
        var cap = await App.capturePage(n, cut ? Math.min(3600, PX / Math.max(cut.w, cut.h)) : PX), pic = cap.canvas;
        if (S.key !== key) throw new Error('changed'); // 写している間に、別のPDFを開いた
        if (cut) { pic = cutCanvas(cap.canvas, cut); cap.canvas.width = cap.canvas.height = 0; }
        var buf = await jpeg(pic); pic.width = pic.height = 0;
        var now = Date.now(), id = rid('p'), box = null;
        var item = { id: id, w: Math.round(cap.w * 100) / 100, h: Math.round(cap.h * 100) / 100,
          from: { book: key, name: src, page: n, app: 'note' }, at: now };
        if (cut) {
          item.cut = { x: r4(cut.x), y: r4(cut.y), w: r4(cut.w), h: r4(cut.h) };
          box = item.box = { x: r4((1 - cut.w) / 2), y: r4((1 - cut.h) / 2), w: r4(cut.w), h: r4(cut.h) };
        }
        recs.push({ id: id, sid: sid, at: now + i, item: item, strokes: copyStrokes(ink, cut, box), data: buf });
      }
      var fid = await pdf;
      if (fid) recs.forEach(function (x) { x.item.from.drive = fid; });
      for (var k = 0; k < recs.length; k++) await put('queue', recs[k]);
      await put('books', Object.assign({}, b, { at: Date.now() }));
      where = cut ? pages[0] + 'ページの一部を切り抜いて、「' + name + '」' : (pages.length > 1 ? pages.length + 'ページを' : pages[0] + 'ページを') + '「' + name + '」';
      done = true;
    } catch (e) {
      console.error(e);
      App.setStatus('スクラップブックに入れられませんでした。もう一度お試しください');
    } finally { adding = false; }
    if (!done) return;
    App.setStatus(where + 'に入れています…');
    var r = await flush();
    if (r === 'ok') App.setStatus(where + 'に入れました。スクラップブックのアプリで見られます');
    else if (r === 'login') App.setStatus(where + 'に入れました。Googleドライブにログインすると、スクラップブックのアプリに届きます');
    else App.setStatus(where + 'に入れました。通信できるようになったら、スクラップブックのアプリに届きます');
  }

  /* ---------- どのスクラップブックに入れるかを選ぶ ---------- */
  function label(p) { return p.length > 1 ? p[0] + '・' + p[1] + 'ページ目' : p[0] + 'ページ目'; }
  // 「ページ全体」か「一部を切り抜く」か（前に選んだほうを、この端末に覚えておく）
  var cutMode = false, canCut = false;
  try { cutMode = localStorage.getItem('ui:scrapCut') === '1'; } catch (e) {}
  async function pick(pages, anchor) {
    if (!S.hasFile) { App.setStatus('先にPDFを開いてください'); return; }
    var seg = '', mode = '';
    canCut = !pages; // 上のボタンから開いたときだけ（ページ一覧からはページ全体）
    if (canCut) mode = '<div class="mseg" id="scrapMode"><button data-mode="page">ページ全体</button><button data-mode="cut">一部を切り抜く</button></div>';
    if (!pages) {
      pages = [S.page];
      var m = S.spread ? App.stillPage() : 0;
      if (m) {
        var lo = Math.min(S.page, m), hi = Math.max(S.page, m);
        seg = '<div class="mseg" id="scrapSeg"><button data-pg="' + lo + '">' + lo + 'ページ</button><button data-pg="' + hi + '">' + hi + 'ページ</button>' +
          '<button data-pg="' + lo + ',' + hi + '">両方</button></div>';
      }
    }
    sel = pages;
    await paint(mode, seg);
    App.toolbar.showPop(menu, anchor);
    if (!menu.classList.contains('open')) return;
    // 送り残しがあれば送り、しばらく見ていなければ、Driveの一覧を取りこんで描き直す
    if (GAuth.hasToken() && Date.now() - pullAt > 60000) {
      flush().then(pull).then(function (ok) { if (ok && menu.classList.contains('open')) return paint(mode, seg); }).catch(function (e) {
        console.error(e);
        if (e.status === 401) GAuth.invalidate();
        if (menu.classList.contains('open')) note('Driveの一覧を取れませんでした。通信を確かめて、開き直してください');
      });
    }
  }
  function note(t) { var n = $('scrapNote'); if (n) { n.hidden = !t; n.textContent = t || ''; } }
  async function paint(mode, seg) {
    var bs = await list();
    menu.innerHTML = '<div class="mhead" id="scrapHead"></div>' + mode + seg +
      '<div class="mnote" id="scrapCutHint">入れる先を選んだら、切り抜きたい所を、ペンで角から角へ引っぱって囲みます</div>' +
      '<div class="mnote" id="scrapNote" hidden></div>' +
      bs.map(function (b) { return '<button class="item" data-sid="' + esc(b.id) + '">' + esc(b.name) + '<small>' + b.pages + 'ページ</small></button>'; }).join('') +
      (bs.length ? '<div class="mline"></div>' : '') +
      '<button class="item" data-new="1">＋ 新しいスクラップブックを作って入れる</button>';
    if (!GAuth.hasToken()) note('Googleドライブにログインすると、いまあるスクラップブックが並びます');
    else if (!pullAt) note('Driveのスクラップブックを確かめています…');
    mark();
  }
  function cutting() { return canCut && cutMode; }
  function mark() {
    var c = cutting(), sg = $('scrapSeg');
    $('scrapHead').textContent = c ? 'ページの一部を切り抜いて、スクラップブックに入れる' : label(sel) + 'を、スクラップブックに入れる';
    menu.querySelectorAll('[data-pg]').forEach(function (b) { b.classList.toggle('on', b.dataset.pg === sel.join(',')); });
    menu.querySelectorAll('[data-mode]').forEach(function (b) { b.classList.toggle('on', (b.dataset.mode === 'cut') === c); });
    if (sg) sg.hidden = c;
    $('scrapCutHint').hidden = !c;
  }
  function into(sid) { if (cutting()) startCut(sid); else add(sid, sel.slice()); }
  menu.addEventListener('click', async function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) {
      cutMode = b.dataset.mode === 'cut';
      try { localStorage.setItem('ui:scrapCut', cutMode ? '1' : '0'); } catch (er) {}
      mark(); return;
    }
    if (b.dataset.pg) { sel = b.dataset.pg.split(',').map(Number); mark(); return; }
    App.toolbar.closePops();
    try {
      var id = b.dataset.sid || (b.dataset.new ? await create() : null);
      if (id) into(id);
    } catch (er) { console.error(er); App.setStatus('スクラップブックを用意できませんでした。もう一度お試しください'); }
  });
  // 上のバーのはさみと、集中モードの小さなバーのはさみ
  function onScissors(e) {
    pick(null, e.currentTarget).catch(function (er) { console.error(er); App.setStatus('スクラップブックの一覧を出せませんでした'); });
  }
  $('scrapBtn').addEventListener('click', onScissors);
  $('focusScrap').addEventListener('click', onScissors);

  /* ---------- 一部を切り抜く ----------
     ペンを紙に当てた所から、離した所までの四角を切り抜く（指はいつもどおり、めくる・動かす）。
     ペンの動きは app.js から hooks.penGrab で受け取る（見開きのもう片方でも、ペンが触れたページで切り抜く） */
  var cutBar = $('cutBar'), cutBox = $('cutBox'), cutSid = null, cg = null;
  async function startCut(sid) {
    var b = await get('books', sid); if (!b || !S.hasFile) return;
    if (App.palette) App.palette.close();
    cutSid = sid;
    $('cutText').textContent = '「' + b.name + '」に入れる所を、ペンで角から角へ引っぱって囲んでください';
    cutBar.hidden = false;
    document.body.classList.add('cutting');
    App.hooks.penGrab = grab;
  }
  function endCut() {
    cutSid = null; cg = null;
    if (App.hooks.penGrab === grab) App.hooks.penGrab = null;
    cutBar.hidden = true; cutBox.hidden = true; cutBox.classList.remove('done');
    document.body.classList.remove('cutting');
  }
  function c01(v) { return Math.max(0, Math.min(1, v)); }
  function cutRect(g) {
    var x0 = c01(Math.min(g.a[0], g.b[0])), x1 = c01(Math.max(g.a[0], g.b[0]));
    var y0 = c01(Math.min(g.a[1], g.b[1])), y1 = c01(Math.max(g.a[1], g.b[1]));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function showBox(g) {
    var r = cutRect(g), rc = g.rc;
    cutBox.style.left = (rc.left + r.x * rc.width) + 'px'; cutBox.style.top = (rc.top + r.y * rc.height) + 'px';
    cutBox.style.width = (r.w * rc.width) + 'px'; cutBox.style.height = (r.h * rc.height) + 'px';
    cutBox.hidden = false;
  }
  var grab = {
    down: function (pt) {
      if (!cutSid) return;
      cutBox.classList.remove('done');
      cg = { n: S.page, rc: S.rc || App.wrap.getBoundingClientRect(), a: pt, b: pt };
      showBox(cg);
    },
    move: function (pt) { if (cg) { cg.b = pt; showBox(cg); } },
    up: function (e) {
      var g = cg; cg = null;
      if (!g || !cutSid) return;
      var r = cutRect(g);
      if (e.type === 'pointercancel' || r.w * g.rc.width < 24 || r.h * g.rc.height < 24) {
        cutBox.hidden = true;
        if (e.type !== 'pointercancel') App.setStatus('もう少し大きく囲んでください（ペンを離さずに、角から角へ引っぱります）');
        return;
      }
      var sid = cutSid;
      App.hooks.penGrab = null; cutSid = null;
      cutBox.classList.add('done');
      setTimeout(function () { if (!cutSid) endCut(); }, 450);
      add(sid, [g.n], r);
    }
  };
  $('cutCancel').addEventListener('click', function () { endCut(); App.setStatus('切り抜きをやめました'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && cutSid) endCut(); });
  App.on('open', endCut);

  /* ---------- 送り残しを送るきっかけ ---------- */
  soon(5000);                                                       // アプリを開いたとき（ログインから戻ったときも）
  App.on('open', function () { soon(3000); });
  window.addEventListener('online', function () { soon(1500); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) { if (timer) flush(); } else soon(1500); });

  window.Scrap = { pick: pick, add: add, list: list, flush: flush, pull: pull, cancelCut: endCut };
})();
