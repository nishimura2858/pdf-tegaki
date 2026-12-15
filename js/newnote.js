/* 新しいノート: Googleドライブの好きなフォルダに、テンプレ（templates.js）から新しいPDFを作って開く
   - ホームの「新しいノート」から。フォルダはアプリの中の一覧でたどって選ぶ（Google Pickerは使わない）
   - 作ったPDFは、ファイルアプリから開いたPDFと同じ扱い。書き込みはそのPDFに反映される（pdf-write.js）
   - 最後に作ったフォルダから始める（localStorage「nn:path」）。テンプレは前回使ったもの（「nn:tpl」）。
   - 開いているフォルダの中に、新しいフォルダも作れる（右上のボタン）
   - ログインが要るときは、ログインから戻ったあとにこの画面を開き直す（after = 'newNote'）
   - 名前の入力欄は、開いたときだけ作る（ページに置いておくと、スクリブルが反応しやすくなるため） */
(function () {
  'use strict';
  var App = window.App;
  var $ = function (id) { return document.getElementById(id); };
  var box = $('nn'), list = $('nnList'), pathEl = $('nnPath'), makeBtn = $('nnMake'), msg = $('nnMsg');
  var path = [], tok = 0, busy = false;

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
    path = read('nn:path', null) || [{ id: 'root', name: 'マイドライブ' }];
    var slot = $('nnNameSlot'); slot.textContent = '';
    var inp = document.createElement('input');
    inp.id = 'nnName'; inp.type = 'text'; inp.value = today(); inp.autocomplete = 'off'; inp.spellcheck = false;
    slot.appendChild(inp);
    msg.textContent = '';
    markTpl();
    box.classList.add('open');
    show();
  }
  // ページを離れるログインなら、戻ってきたあとに pdf-open.js がこの画面を開き直す
  function login() {
    Promise.resolve(GAuth.getToken('newNote')).then(function (t) { if (t) { if (box.classList.contains('open')) show(); else open(); } },
      function (e) { App.setStatus(PdfOpen.message(e && e.message)); });
  }
  function close() { tok++; box.classList.remove('open'); $('nnNameSlot').textContent = ''; busy = false; makeBtn.disabled = false; Tpl.close(); }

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
    $('nnNewDir').hidden = !here;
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

  /* ---------- テンプレ ---------- */
  function markTpl() {
    var it = Tpl.info();
    $('nnTplImg').src = Tpl.thumb();
    $('nnTplImg').parentNode.classList.toggle('land', it.land);
    $('nnTplName').textContent = it.label;
  }
  $('nnTpl').addEventListener('click', function () { Tpl.open('pick'); });
  Tpl.onChange(function () { if (box.classList.contains('open')) markTpl(); });

  /* ---------- 新しいフォルダ ---------- */
  $('nnNewDir').addEventListener('click', function () {
    if ($('nnDirName')) { $('nnDirName').focus(); return; }
    var at = path[path.length - 1]; if (!at || at.id === 'shared') return;
    var f = document.createElement('div'); f.className = 'nn-newdir';
    f.innerHTML = FOLDER + '<span class="nn-dirslot"></span><button class="nn-dirok">作る</button><button class="nn-dirno">やめる</button>';
    var inp = document.createElement('input');
    inp.id = 'nnDirName'; inp.type = 'text'; inp.placeholder = '新しいフォルダの名前'; inp.autocomplete = 'off'; inp.spellcheck = false;
    f.querySelector('.nn-dirslot').appendChild(inp);
    list.insertBefore(f, list.firstChild);
    list.scrollTop = 0;
    inp.focus();
    inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); makeDir(at, f); } });
    f.querySelector('.nn-dirok').addEventListener('click', function () { makeDir(at, f); });
    f.querySelector('.nn-dirno').addEventListener('click', function () { f.remove(); });
  });
  async function makeDir(at, f) {
    var inp = $('nnDirName'), name = String(inp && inp.value || '').replace(/[\\/]/g, '-').trim();
    if (!name) { inp && inp.focus(); return; }
    if (f.dataset.busy) return;
    f.dataset.busy = '1'; f.classList.add('busy');
    try {
      var t = await token();
      var d = await Drive.createFolder(at.id, name, t);
      if (path[path.length - 1] !== at) return; // 待つ間にほかのフォルダへ移っていた
      path.push({ id: d.id, name: d.name || name }); // 作ったフォルダに入る（そのままノートを作れる）
      show();
      App.setStatus('フォルダ「' + (d.name || name) + '」を作りました');
    } catch (e) {
      console.error(e);
      delete f.dataset.busy; f.classList.remove('busy');
      if (e.status === 401) { GAuth.invalidate(); App.setStatus('Googleドライブにログインし直してください'); }
      else if (e.status === 403) App.setStatus('このフォルダの中には作れません（書き込む権限がありません）');
      else App.setStatus('フォルダを作れませんでした。通信を確かめてください');
    }
  }

  /* ---------- 作る ---------- */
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
      var bytes = await Tpl.makePdf(name.replace(/\.pdf$/, ''));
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
