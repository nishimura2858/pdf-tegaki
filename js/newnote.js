/* 新しいノート: Googleドライブの好きなフォルダに、真っさらなPDF（白紙・方眼・罫線、縦・横）を作って開く
   - ホームの「新しいノート」から。フォルダはアプリの中の一覧でたどって選ぶ（Google Pickerは使わない）
   - 作ったPDFは、ファイルアプリから開いたPDFと同じ扱い。書き込みはそのPDFに反映される（pdf-write.js）
   - 最後に作ったフォルダから始める（localStorage「nn:path」）。紙の種類も覚えておく（「nn:paper」）
   - ログインが要るときは、ログインから戻ったあとにこの画面を開き直す（after = 'newNote'）
   - 名前の入力欄は、開いたときだけ作る（ページに置いておくと、スクリブルが反応しやすくなるため） */
(function () {
  'use strict';
  var App = window.App;
  var $ = function (id) { return document.getElementById(id); };
  var A4 = { w: 595, h: 842 }, LINE = '#c7d1de';
  var box = $('nn'), list = $('nnList'), pathEl = $('nnPath'), makeBtn = $('nnMake'), msg = $('nnMsg');
  var path = [], tok = 0, busy = false, paper = { bg: 'lined', land: false };

  function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function today() { var d = new Date(); return 'ノート ' + (d.getMonth() + 1) + '月' + d.getDate() + '日'; }
  var FOLDER = '<svg viewBox="0 0 24 24"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>';
  var DRIVE = '<svg viewBox="0 0 24 24"><path d="M8.5 4h7l5.5 9.5-3.5 6h-11L3 13.5z"/><path d="M8.5 4l5.5 9.5H21M3 13.5h11l-3.5 6"/></svg>';

  /* ---------- 開く・閉じる ---------- */
  function open() {
    if (!window.GAuth || !window.Drive) return;
    if (!navigator.onLine) { App.setStatus('新しいノートは、インターネットにつながっているときに作れます'); return; }
    if (!GAuth.hasToken()) { login(); return; } // ログイン（タップの直後に）
    paper = read('nn:paper', paper);
    path = read('nn:path', null) || [{ id: 'root', name: 'マイドライブ' }];
    var slot = $('nnNameSlot'); slot.textContent = '';
    var inp = document.createElement('input');
    inp.id = 'nnName'; inp.type = 'text'; inp.value = today(); inp.autocomplete = 'off'; inp.spellcheck = false;
    slot.appendChild(inp);
    msg.textContent = '';
    markPaper();
    box.classList.add('open');
    show();
  }
  // ページを離れるログインなら、戻ってきたあとに pdf-open.js がこの画面を開き直す
  function login() {
    Promise.resolve(GAuth.getToken('newNote')).then(function (t) { if (t) { if (box.classList.contains('open')) show(); else open(); } },
      function (e) { App.setStatus(PdfOpen.message(e && e.message)); });
  }
  function close() { tok++; box.classList.remove('open'); $('nnNameSlot').textContent = ''; busy = false; makeBtn.disabled = false; }

  /* ---------- フォルダの一覧 ---------- */
  async function token() {
    var t = await GAuth.ensure();
    if (!t) throw Object.assign(new Error('login'), { status: 401 });
    return t;
  }
  function row(attrs, icon, name, chev) {
    return '<button class="nn-row" ' + attrs + '>' + icon + '<span>' + esc(name) + '</span>' + (chev ? '<i>›</i>' : '') + '</button>';
  }
  async function show() {
    var my = ++tok, at = path[path.length - 1];
    pathEl.textContent = at ? at.name : '場所';
    $('nnBack').style.visibility = path.length ? '' : 'hidden';
    var here = at && at.id !== 'shared'; // 「共有アイテム」そのものには作れない（中のフォルダを選ぶ）
    makeBtn.disabled = !here;
    makeBtn.textContent = here ? '「' + at.name + '」に作る' : 'フォルダを選んでください';
    list.innerHTML = '<p class="nn-note">読み込み中…</p>';
    try {
      var t = await token(), html = '';
      if (!at) { // いちばん上: マイドライブ・共有ドライブ・最近使ったフォルダ
        var drives = await Drive.listSharedDrives(t);
        if (my !== tok) return;
        html += row('data-go="root" data-name="マイドライブ"', DRIVE, 'マイドライブ', true);
        drives.forEach(function (d) { html += row('data-go="' + esc(d.id) + '" data-name="' + esc(d.name) + '"', DRIVE, d.name, true); });
        html += row('data-go="shared" data-name="共有アイテム"', DRIVE, '共有アイテム', true);
        var rec = read('nn:recent', []);
        if (rec.length) {
          html += '<p class="nn-sub">最近ノートを作ったフォルダ</p>';
          rec.forEach(function (r, i) { html += row('data-recent="' + i + '"', FOLDER, r.path[r.path.length - 1].name, true); });
        }
        list.innerHTML = html;
        return;
      }
      var fs = await Drive.listFolders(at.id, t);
      if (my !== tok) return;
      fs.forEach(function (f) { html += row('data-go="' + esc(f.id) + '" data-name="' + esc(f.name) + '"', FOLDER, f.name, true); });
      list.innerHTML = html || '<p class="nn-note">この中にフォルダはありません。下のボタンで、ここにノートを作れます</p>';
    } catch (e) {
      if (my !== tok) return;
      console.error(e);
      if (e.status === 401) { GAuth.invalidate(); list.innerHTML = '<p class="nn-note">Googleドライブにログインし直してください</p><button class="btn on nn-login" data-login="1">ログイン</button>'; }
      else if (e.status === 404 && path.length > 1) { path = [path[0]]; show(); } // フォルダがなくなっていた
      else list.innerHTML = '<p class="nn-note">フォルダを読み込めませんでした。通信を確かめてください</p>';
    }
  }
  list.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.login) { login(); return; }
    if (b.dataset.recent) { var r = read('nn:recent', [])[+b.dataset.recent]; if (r) { path = r.path.slice(); show(); } return; }
    if (b.dataset.go) { path.push({ id: b.dataset.go, name: b.dataset.name }); show(); }
  });
  $('nnBack').addEventListener('click', function () { if (path.length) { path.pop(); show(); } });
  $('nnClose').addEventListener('click', close);
  box.addEventListener('click', function (e) { if (e.target === box) close(); });

  /* ---------- 紙の種類 ---------- */
  function markPaper() {
    Array.prototype.forEach.call(box.querySelectorAll('[data-bg]'), function (b) { b.classList.toggle('on', b.dataset.bg === paper.bg); });
    Array.prototype.forEach.call(box.querySelectorAll('[data-land]'), function (b) { b.classList.toggle('on', (b.dataset.land === '1') === paper.land); });
  }
  box.addEventListener('click', function (e) {
    var b = e.target.closest('[data-bg],[data-land]'); if (!b) return;
    if (b.dataset.bg) paper.bg = b.dataset.bg; else paper.land = b.dataset.land === '1';
    write('nn:paper', paper); markPaper();
  });

  /* ---------- 作る ---------- */
  async function makeBytes(title) {
    await PdfWrite.loadLib();
    var L = PDFLib, pdf = await L.PDFDocument.create();
    var w = paper.land ? A4.h : A4.w, h = paper.land ? A4.w : A4.h;
    var page = pdf.addPage([w, h]), c = L.rgb(0xc7 / 255, 0xd1 / 255, 0xde / 255);
    if (paper.bg !== 'blank') App.paperLines(w, h, paper.bg).forEach(function (l) {
      page.drawLine({ start: { x: l[0], y: h - l[1] }, end: { x: l[2], y: h - l[3] }, thickness: 0.6, color: c });
    });
    pdf.setTitle(title); pdf.setCreator('手書きノート'); pdf.setProducer('手書きノート');
    var now = new Date(); pdf.setCreationDate(now); pdf.setModificationDate(now);
    // 同じ紙を何冊作っても、別のノートになるように（ノートは中身で見分けるため）
    pdf.getInfoDict().set(L.PDFName.of('TegakiNote'), L.PDFString.of(Date.now().toString(36) + Math.random().toString(36).slice(2)));
    return pdf.save();
  }
  async function freeName(at, base, t) {
    var names = await Drive.namesLike(at.id, base, t);
    var n = base + '.pdf';
    for (var i = 2; names.indexOf(n) >= 0 && i < 100; i++) n = base + ' (' + i + ').pdf';
    return n;
  }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  makeBtn.addEventListener('click', async function () {
    var at = path[path.length - 1]; if (!at || at.id === 'shared' || busy) return;
    var inp = $('nnName'), base = String(inp && inp.value || '').replace(/\.pdf$/i, '').replace(/[\\/]/g, '-').trim() || today();
    busy = true; makeBtn.disabled = true; msg.textContent = 'ノートを作っています…';
    var my = tok;
    try {
      var t = await token();
      var name = await freeName(at, base, t);
      var bytes = await makeBytes(name.replace(/\.pdf$/, ''));
      var res = await Drive.createPdf(at.id, name, bytes, t);
      // 書き込みを反映する先は、いま作ったこのPDF（名前で探さなくても見つかるように）
      var sha = hex(await crypto.subtle.digest('SHA-256', bytes));
      try { localStorage.setItem('pdfw:' + sha, JSON.stringify({ fileId: res.id, md5: res.md5Checksum })); } catch (e) {}
      // 最近ノートを作ったフォルダ（5つまで）と、次に開く場所
      var p = path.slice(), key = p.map(function (x) { return x.id; }).join('/');
      write('nn:path', p);
      write('nn:recent', [{ path: p }].concat(read('nn:recent', []).filter(function (r) {
        return r.path.map(function (x) { return x.id; }).join('/') !== key;
      })).slice(0, 5));
      if (my !== tok) return;
      close();
      var buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      await PdfOpen.openBuffer(buf, name);
      App.setStatus('「' + at.name + '」に「' + name + '」を作りました');
    } catch (e) {
      console.error(e);
      if (my !== tok) return;
      busy = false; makeBtn.disabled = false;
      if (e.status === 401) { GAuth.invalidate(); msg.textContent = 'Googleドライブにログインし直してから、もう一度押してください'; }
      else if (e.status === 403) msg.textContent = 'このフォルダには作れません（書き込む権限がありません）';
      else msg.textContent = 'ノートを作れませんでした。通信を確かめて、もう一度押してください';
    }
  });

  window.NewNote = { open: open, close: close };
})();
