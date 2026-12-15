/* テンプレ（新しいノートのひな形）
   - 基本のテンプレ: 白紙・方眼・罫線・ドット・コーネル（縦・横）。線はPDFの中に線として描く
   - 自分のテンプレ: ファイルアプリから選んだPDF。この端末（IndexedDB）と、Googleドライブ「PDF手書きデータ/テンプレ」に置く
       'tpl:list' = [{ id, name, pages, w, h, thumb, at }] ／ 'tpl:data:<id>' = PDFの中身
   - 新しいノートで使うテンプレ（前回使ったもの）は localStorage「nn:tpl」= { id: 'b:lined' | 'u:<id>', land }
   - 選ぶ画面は、新しいノートの画面からも、ホームの設定からも開く（設定からは、消したり足したりする） */
(function () {
  'use strict';
  var App = window.App;
  var $ = function (id) { return document.getElementById(id); };
  var MM = 72 / 25.4, A4 = { w: 595, h: 842 }, LINE = [0xc7 / 255, 0xd1 / 255, 0xde / 255], LINE_CSS = '#c7d1de';
  var BUILTIN = [
    { id: 'b:blank', name: '白紙' },
    { id: 'b:grid', name: '方眼' },
    { id: 'b:lined', name: '罫線' },
    { id: 'b:dot', name: 'ドット' },
    { id: 'b:cornell', name: 'コーネル' }
  ];

  function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }
  function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function idb(mode, fn) { return PdfOpen.idb(mode, fn); }

  /* ---------- 基本のテンプレの線 ---------- */
  // { lines: [[x1,y1,x2,y2]...], dots: [[x,y]...] }（上から下への座標、単位はポイント）
  function shapes(kind, w, h) {
    var out = { lines: [], dots: [] }, x, y;
    if (kind === 'grid' || kind === 'lined') out.lines = App.paperLines(w, h, kind);
    else if (kind === 'dot') {
      var g = 5 * MM;
      for (y = g; y < h - 0.5; y += g) for (x = g; x < w - 0.5; x += g) out.dots.push([x, y]);
    } else if (kind === 'cornell') {
      var top = 25 * MM, gap = 8 * MM, side = 10 * MM, foot = h - 45 * MM, cue = side + (w - side * 2) * 0.28;
      out.lines.push([side, top - gap, w - side, top - gap]);           // 見出しの下
      for (y = top; y < foot - 2; y += gap) out.lines.push([cue, y, w - side, y]); // ノート欄の罫線
      out.lines.push([cue, top - gap, cue, foot]);                     // キーワード欄との境
      out.lines.push([side, foot, w - side, foot]);                    // まとめ欄の上
    }
    return out;
  }
  function kindOf(id) { return String(id).slice(2); }
  function info(sel) {
    sel = sel || current();
    if (sel.id.indexOf('u:') === 0) {
      var u = userList().filter(function (t) { return 'u:' + t.id === sel.id; })[0];
      if (u) return { user: true, id: sel.id, name: u.name, label: u.name + (u.pages > 1 ? '（' + u.pages + 'ページ）' : ''), thumb: u.thumb, land: u.w > u.h, meta: u };
      sel = { id: 'b:lined', land: false };
    }
    var b = BUILTIN.filter(function (t) { return t.id === sel.id; })[0] || BUILTIN[2];
    return { user: false, id: b.id, name: b.name, label: b.name + '（' + (sel.land ? '横' : '縦') + '）', land: !!sel.land };
  }

  /* ---------- 小さな見本の絵 ---------- */
  var thumbCache = {};
  function builtinThumb(id, land) {
    var k = id + (land ? ':l' : ':p');
    if (thumbCache[k]) return thumbCache[k];
    var w = land ? A4.h : A4.w, h = land ? A4.w : A4.h, s = 240 / Math.max(w, h);
    var c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    var ctx = c.getContext('2d'), sh = shapes(kindOf(id), w, h);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = LINE_CSS; ctx.fillStyle = '#b4c0d0'; ctx.lineWidth = 1;
    ctx.beginPath();
    sh.lines.forEach(function (l) { ctx.moveTo(l[0] * s, l[1] * s); ctx.lineTo(l[2] * s, l[3] * s); });
    ctx.stroke();
    sh.dots.forEach(function (d) { ctx.fillRect(d[0] * s - 0.6, d[1] * s - 0.6, 1.2, 1.2); });
    return (thumbCache[k] = c.toDataURL('image/png'));
  }

  /* ---------- 自分のテンプレ（この端末） ---------- */
  var users = null; // 読み込んだ一覧（同期的に使うため、起動時に読んでおく）
  function userList() { return users || []; }
  function loadUsers() {
    return idb('readonly', function (st) { return st.get('tpl:list'); })
      .then(function (l) { users = Array.isArray(l) ? l : []; return users; }, function () { users = users || []; return users; });
  }
  function saveUsers() { return idb('readwrite', function (st) { st.put(users, 'tpl:list'); }); }
  // PDFの中身から、テンプレを1つこの端末に入れる（extra: Driveの fileId など）
  async function addBuffer(buf, name, extra) {
    var doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf.slice(0)) }).promise;
    var page = await doc.getPage(1), vp0 = page.getViewport({ scale: 1 });
    var s = 240 / Math.max(vp0.width, vp0.height), vp = page.getViewport({ scale: s * 2 });
    var c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    var id = (extra && extra.id) || Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    var meta = { id: id, name: name, pages: doc.numPages, w: vp0.width, h: vp0.height,
      thumb: c.toDataURL('image/jpeg', 0.8), at: Date.now(), fileId: (extra && extra.fileId) || null };
    doc.destroy();
    await idb('readwrite', function (st) { st.put(buf, 'tpl:data:' + id); });
    await loadUsers();
    users.push(meta); await saveUsers();
    return meta;
  }
  async function addFiles(files) {
    var added = 0, bad = 0;
    for (var i = 0; i < files.length; i++) {
      try { await addBuffer(await files[i].arrayBuffer(), files[i].name.replace(/\.pdf$/i, '')); added++; }
      catch (e) { console.error(e); bad++; }
    }
    if (added) sync();
    return { added: added, bad: bad };
  }
  async function removeUser(id) {
    await loadUsers();
    var gone = users.filter(function (t) { return t.id === id; })[0];
    users = users.filter(function (t) { return t.id !== id; });
    await saveUsers();
    await idb('readwrite', function (st) { st.delete('tpl:data:' + id); });
    var cur = read('nn:tpl', null);
    if (cur && cur.id === 'u:' + id) write('nn:tpl', { id: 'b:lined', land: false });
    // Driveからも消す（ごみ箱へ）。つながらないときは覚えておいて、あとで消す
    if (gone && gone.fileId) { write('tpl:gone', read('tpl:gone', []).concat([gone.fileId])); sync(); }
  }

  /* ---------- Googleドライブと合わせる ----------
     Driveの「PDF手書きデータ/テンプレ」に、自分のテンプレのPDFを置く（どの端末でも同じテンプレが出るように）
     - この端末にだけあるもの → Driveに送る
     - Driveにだけあるもの → この端末に取ってくる（ほかの端末で入れたもの）
     - 前はDriveにあったのに、今はないもの → ほかの端末で消したので、この端末からも消す
     - この端末で消したもの（tpl:gone）→ Driveでもごみ箱へ */
  var syncing = null;
  function sync() {
    if (syncing) return syncing.then(function () { return run(); }); // 終わったら、もう一度だけ
    return run();
    function run() {
      if (syncing) return syncing;
      syncing = doSync().catch(function (e) { console.error(e); }).then(function (changed) {
        syncing = null;
        if (changed) { render0(); emit(); }
      });
      return syncing;
    }
  }
  async function doSync() {
    if (!window.GAuth || !window.Drive || !navigator.onLine || !GAuth.hasToken()) return false;
    var t = await GAuth.ensure(); if (!t) return false;
    await loadUsers();
    var changed = false;
    var gone = read('tpl:gone', []);
    for (var g = 0; g < gone.length; g++) {
      try { await Drive.trashFile(gone[g], t); } catch (e) { if (e.status !== 404) throw e; }
    }
    if (gone.length) write('tpl:gone', []);
    var remote = await Drive.listTemplates(t), byFile = {}, byTpl = {};
    remote.forEach(function (f) { byFile[f.id] = f; if (f.appProperties && f.appProperties.tplId) byTpl[f.appProperties.tplId] = f; });
    // この端末のもの
    var keep = [];
    for (var i = 0; i < users.length; i++) {
      var u = users[i], r = (u.fileId && byFile[u.fileId]) || byTpl[u.id];
      if (r) {
        var nm = String(r.name || '').replace(/\.pdf$/i, '');
        if (nm && nm !== u.name) { u.name = nm; changed = true; } // Driveで名前を変えたら、それに合わせる
        u.fileId = r.id; keep.push(u);
      } else if (u.fileId) { // ほかの端末で消した
        await idb('readwrite', function (st) { st.delete('tpl:data:' + u.id); });
        changed = true;
      } else { // まだ送っていない
        var data = await idb('readonly', function (st) { return st.get('tpl:data:' + u.id); });
        if (data) {
          var res = await Drive.uploadTemplate(u.name + '.pdf', u.id, data, t);
          u.fileId = res.id; changed = true;
        }
        keep.push(u);
      }
    }
    var had = {}; keep.forEach(function (u) { had[u.fileId] = 1; had['t:' + u.id] = 1; });
    users = keep; await saveUsers();
    // Driveにだけあるもの（ほかの端末で入れた）
    for (var j = 0; j < remote.length; j++) {
      var f = remote[j], tid = f.appProperties && f.appProperties.tplId;
      if (had[f.id] || (tid && had['t:' + tid])) continue;
      try {
        var buf = await Drive.downloadFile(f.id, t);
        await addBuffer(buf, String(f.name || 'テンプレ').replace(/\.pdf$/i, ''), { id: tid || null, fileId: f.id });
        changed = true;
      } catch (e) { console.error(e); }
    }
    return changed;
  }

  /* ---------- いま選んでいるテンプレ ---------- */
  function current() {
    var t = read('nn:tpl', null);
    if (!t) { // 前の版の「紙の種類」（nn:paper）を引き継ぐ
      var p = read('nn:paper', { bg: 'lined', land: false });
      t = { id: 'b:' + (p.bg || 'lined'), land: !!p.land };
    }
    return t;
  }
  function choose(sel) { write('nn:tpl', sel); emit(); }
  var subs = [];
  function onChange(fn) { subs.push(fn); }
  function emit() { subs.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } }); }

  /* ---------- テンプレから新しいPDFを作る ---------- */
  async function makePdf(title, sel) {
    await PdfWrite.loadLib();
    var L = PDFLib, it = info(sel), pdf;
    if (it.user) {
      var data = await idb('readonly', function (st) { return st.get('tpl:data:' + it.meta.id); });
      if (!data) throw new Error('テンプレのPDFが見つかりません');
      pdf = await L.PDFDocument.load(data, { ignoreEncryption: true });
    } else {
      pdf = await L.PDFDocument.create();
      var w = it.land ? A4.h : A4.w, h = it.land ? A4.w : A4.h;
      var page = pdf.addPage([w, h]), c = L.rgb(LINE[0], LINE[1], LINE[2]), sh = shapes(kindOf(it.id), w, h);
      sh.lines.forEach(function (l) { page.drawLine({ start: { x: l[0], y: h - l[1] }, end: { x: l[2], y: h - l[3] }, thickness: 0.6, color: c }); });
      var dc = L.rgb(0.68, 0.74, 0.82); // 点は、長さのほとんどない丸い端の線で描く（円より軽い）
      sh.dots.forEach(function (d) { page.drawLine({ start: { x: d[0], y: h - d[1] }, end: { x: d[0] + 0.01, y: h - d[1] }, thickness: 1.4, color: dc, lineCap: L.LineCapStyle.Round }); });
    }
    pdf.setTitle(title); pdf.setCreator('手書きノート'); pdf.setProducer('手書きノート');
    var now = new Date(); pdf.setCreationDate(now); pdf.setModificationDate(now);
    // 同じテンプレから何冊作っても、別のノートになるように（ノートは中身で見分けるため）
    pdf.getInfoDict().set(L.PDFName.of('TegakiNote'), L.PDFString.of(Date.now().toString(36) + Math.random().toString(36).slice(2)));
    return pdf.save();
  }

  /* ---------- 選ぶ画面 ---------- */
  var box = $('tp'), body = $('tpBody'), mode = 'pick', land = false;
  var fileIn = $('tpFile');
  function card(sel, it, thumb, on) {
    return '<div class="tp-card' + (on ? ' on' : '') + '">' +
      '<button class="tp-pick" data-id="' + esc(sel.id) + '"' + (sel.land ? ' data-land="1"' : '') + '>' +
      '<span class="tp-img' + (it.land ? ' land' : '') + '"><img src="' + thumb + '" alt=""></span>' +
      '<b>' + esc(it.name) + '</b>' + (it.user && it.meta.pages > 1 ? '<small>' + it.meta.pages + 'ページ</small>' : '') + '</button>' +
      (it.user && mode === 'manage' ? '<button class="tp-del" data-del="' + esc(it.meta.id) + '" aria-label="消す">×</button>' : '') +
      '</div>';
  }
  function render() {
    var cur = current(), html = '';
    html += '<div class="tp-sechead"><h3>基本</h3><div class="nn-seg"><button data-orient="0"' + (land ? '' : ' class="on"') + '>縦</button><button data-orient="1"' + (land ? ' class="on"' : '') + '>横</button></div></div>';
    html += '<div class="tp-grid">' + BUILTIN.map(function (b) {
      var sel = { id: b.id, land: land };
      return card(sel, info(sel), builtinThumb(b.id, land), cur.id === b.id && !!cur.land === land);
    }).join('') + '</div>';
    html += '<div class="tp-sechead"><h3>自分のテンプレ</h3></div><div class="tp-grid">';
    html += userList().map(function (t) {
      var sel = { id: 'u:' + t.id, land: false };
      return card(sel, info(sel), t.thumb, cur.id === sel.id);
    }).join('');
    html += '<div class="tp-card"><button class="tp-add" id="tpAdd"><span class="tp-img"><i>＋</i></span><b>PDFから追加</b><small>ファイルアプリから</small></button></div></div>';
    if (!userList().length) html += '<p class="tp-note">授業プリントの枠や、学習計画の表など、よく使うPDFを入れておくと、新しいノートを作るときに選べます。入れたPDFは、Googleドライブの「PDF手書きデータ」の中の「テンプレ」にも取っておきます。</p>';
    else if (mode === 'manage') html += '<p class="tp-note">押すと、次に新しいノートを作るときのテンプレになります。自分のテンプレは × で消せます（Googleドライブからも消えます）。</p>';
    body.innerHTML = html;
  }
  function open(m) {
    mode = m || 'pick';
    land = !!current().land;
    $('tpTitle').textContent = mode === 'manage' ? 'テンプレ' : 'テンプレを選ぶ';
    box.classList.add('open');
    render();
    loadUsers().then(render);
    sync();
  }
  function close() { box.classList.remove('open'); }
  function render0() { if (box.classList.contains('open')) render(); }
  box.addEventListener('click', async function (e) {
    if (e.target === box) { close(); return; }
    var b = e.target.closest('button'); if (!b) return;
    if (b.id === 'tpClose') { close(); return; }
    if (b.id === 'tpAdd') { fileIn.value = ''; fileIn.click(); return; } // タップのその場で開く
    if (b.dataset.orient) { land = b.dataset.orient === '1'; render(); return; }
    if (b.dataset.del) {
      var t = userList().filter(function (x) { return x.id === b.dataset.del; })[0];
      if (t && confirm('テンプレ「' + t.name + '」を消しますか？（このテンプレで作ったノートは消えません）')) {
        await removeUser(t.id); render(); emit();
      }
      return;
    }
    if (b.dataset.id) {
      choose({ id: b.dataset.id, land: b.dataset.land === '1' });
      if (mode === 'pick') close(); else { render(); App.setStatus('次の新しいノートは「' + info().label + '」で作ります'); }
    }
  });
  fileIn.addEventListener('change', async function () {
    var files = Array.prototype.slice.call(fileIn.files || []);
    if (!files.length) return;
    body.insertAdjacentHTML('afterbegin', '<p class="tp-note tp-busy">読み込んでいます…</p>');
    var r = await addFiles(files);
    render(); emit();
    if (r.bad) App.setStatus(r.bad + 'つのPDFを読み込めませんでした');
    else if (r.added) App.setStatus('テンプレを' + r.added + 'つ追加しました');
  });

  loadUsers().then(emit);
  setTimeout(sync, 4000); // 起動してしばらくしてから、Driveと合わせる

  window.Tpl = {
    open: open, close: close, current: current, info: info, makePdf: makePdf, onChange: onChange,
    thumb: function (sel) { var it = info(sel); return it.user ? it.thumb : builtinThumb(it.id, it.land); }
  };
})();
