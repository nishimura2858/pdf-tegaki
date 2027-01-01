/* スクラップブック: いいなと思ったページを、本をまたいで1冊にまとめる
   - 読書ノート（dokusho/）では、本のページを入れる（作る）だけ。見る・書く・並べ替える・PDFにするのは、
     スクラップブックのアプリ（scrap/）で行う。どちらもこのファイルを使う（window.DK_APP === 'scrap' のときがスクラップブックのアプリ）
   - コピー型: 入れた時点のページの絵（JPEG）と、そのページの書き込み・付箋を写して、独立したノートにする
     （あとで元の本に書き足しても、スクラップブックには反映されない。元の本を端末から消しても読める）
   - どの本の何ページから写したかも覚えておき、「元の本を開く」でそのページへ戻れる
   - スクラップブックの中でも、ペン・マーカー・付箋が使える。ページ一覧で並べ替え・削除ができる
   - 「PDFにして共有」で、書き込みと出典つきのPDFにできる
   記録（Store の books、kind: 'scrap'）: { id, name, items: [{ id, w, h, from: { book, name, page }, at, file }], … }
   - items は写した順。並べ替え・削除は、開いている間は書き込みデータの layout に持ち、次に開くときに items に反映する
   - 切り抜きは、別のページへ移して、1枚にいくつも並べられる。移した切り抜きは、行き先の items の more に入る（Source.pieces）
   ページの絵（Store の pages）: { id, scrap, data: JPEG, w, h } */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var LIB = 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js';
  var PX = 2000;          // 写すページの絵の、長い辺の大きさ
  var curItems = [];      // 開いているスクラップブックのページ（写した順）
  var menu = $('scrapMenu'), sel = [], adding = false;
  var SCRAP_APP = window.DK_APP === 'scrap';

  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function askName(msg, def) {
    var n = window.prompt(msg, def || '');
    n = n && n.trim();
    return n ? n.slice(0, 60) : null;
  }
  async function list() {
    return (await Store.books()).filter(function (b) { return b.kind === 'scrap'; })
      .sort(function (a, b) { return (b.editedAt || b.addedAt || 0) - (a.editedAt || a.addedAt || 0); });
  }
  function isOpen(id) { return S.hasFile && S.key === id; }
  function touched(id) { if (window.Sync) Sync.scrapChanged(id); }

  /* ---------- 作る・名前を変える・削除 ---------- */
  async function create(name) {
    name = name || askName('新しいスクラップブックの名前（例: 音読指導）');
    if (!name) return null;
    var id = Source.rid('s:');
    await Store.putBook({ id: id, kind: 'scrap', name: name, items: [], pages: 0, addedAt: Date.now(), editedAt: Date.now(), dirty: true });
    touched(id);
    return id;
  }
  async function rename(id) {
    var b = await Store.getBook(id); if (!b) return;
    var n = askName('スクラップブックの名前', b.name); if (!n || n === b.name) return;
    await Store.patchBook(id, { name: n, dirty: true, editedAt: Date.now() });
    touched(id);
  }
  async function remove(id) {
    var b = await Store.getBook(id); if (!b) return;
    var n = b.items ? b.items.length : 0;
    if (!window.confirm('スクラップブック「' + b.name + '」を削除しますか？\n' + (n ? n + 'ページぶんの写しと、その書き込みが消えます。' : '') + '（元の本はそのままです）')) return;
    if (isOpen(id)) { App.closeDoc(); Library.forget(id); }
    // Driveにあるぶんは、あとで sync.js がゴミ箱へ入れる
    var gone = (await Store.getKV('scrap:gone')) || [];
    gone.push({ id: id, folder: b.drive && b.drive.folder || '' });
    await Store.putKV('scrap:gone', gone);
    await Store.removeScrap(id);
    Source.pics(b.items).forEach(function (it) { Source.forgetImage(it.id); });
    App.setStatus('スクラップブック「' + b.name + '」を削除しました');
    touched(id);
  }

  /* ---------- 並べ替え・削除を反映した見え方 ----------
     rec.items は写した順のまま。ann.layout があれば、その並びが今の見え方。
     戻り値: { items: 今の並びのページ, ann: layout を外した書き込み, removed: 削除されたページ, changed } */
  function view(rec, ann) {
    var items = rec.items || [];
    ann = ann || {};
    if (!Array.isArray(ann.layout) || !ann.layout.length) return { items: items, ann: ann, removed: [], changed: false };
    var out = [], used = {};
    ann.layout.forEach(function (e) { var it = items[e.src - 1]; if (it && !used[it.id]) { used[it.id] = true; out.push(it); } });
    var a = { version: 1, pdf: ann.pdf, pages: ann.pages || {} };
    if (ann.notes) a.notes = ann.notes;
    return { items: out, ann: a, removed: items.filter(function (it) { return !used[it.id]; }), changed: true };
  }
  // 開いていないスクラップブックの、並べ替え・削除を items に反映して保存し直す
  async function normalize(id) {
    var rec = await Store.getBook(id);
    if (!rec || rec.kind !== 'scrap' || isOpen(id)) return rec;
    var ann = await Store.getAnn(id), v = view(rec, ann);
    if (!v.changed) return rec;
    var rm = Source.pics(v.removed);
    for (var i = 0; i < rm.length; i++) { await Store.delPage(rm[i].id); Source.forgetImage(rm[i].id); }
    var trash = (rec.trash || []).concat(rm.map(function (it) { return it.file; }).filter(Boolean));
    await Store.putAnn(id, v.ann);
    await Store.patchBook(id, { items: v.items, pages: v.items.length, trash: trash.length ? trash : undefined });
    return Store.getBook(id);
  }

  /* ---------- 開く ---------- */
  async function open(id, at) {
    var rec = await normalize(id);
    if (!rec) return false;
    if (!rec.items.length) {
      App.setStatus('このスクラップブックには、まだページがありません。読書ノートで本を開いて、上のはさみのボタンから入れてください');
      return false;
    }
    // ほかの端末で入れたページの絵が、この端末にまだなければ、Driveから取る
    var have = {}; (await Store.pageKeys(id)).forEach(function (k) { have[k] = true; });
    var need = rec.items.reduce(function (a, it) { return a.concat(Source.pieces(it)); }, []);
    var miss = need.filter(function (q) { return !have[q.id]; });
    if (miss.length) {
      App.setStatus('スクラップブックのページを、Driveから取っています…');
      if (!window.Sync || !(await Sync.fetchPages(rec, miss))) {
        App.setStatus('スクラップブックのページを取れませんでした。Googleドライブにログインして、もう一度お試しください');
        return false;
      }
    }
    var ann = await Store.getAnn(id);
    curItems = rec.items.slice();
    App.openDoc(Source.imageDoc(curItems), rec.name, id, ann, 'scrap', at || App.lastPage(id) || rec.last || 1);
    Library.opened(id, curItems.length, !!rec.thumb);
    return true;
  }
  // 開いているスクラップブックの n ページ目の、元の本とページ
  function sourceOf(n) {
    if (!S.hasFile || S.kind !== 'scrap') return null;
    return sourcesOf(n)[0] || null;
  }
  // 切り抜きをいくつか並べたページでは、出典もいくつかある（同じページからのものは1つに）
  function sourcesOf(n) {
    var it = itemAt(n), seen = {};
    return !it ? [] : Source.pieces(it).map(function (q) { return q.from; }).filter(function (f) {
      var k = f && (f.book || '') + '|' + f.name + '|' + f.page;
      if (!f || seen[k]) return false;
      return (seen[k] = true);
    });
  }
  function sourceText(n) {
    var l = sourcesOf(n);
    return l.length ? '「' + l[0].name + '」' + l[0].page + 'ページ' + (l.length > 1 ? ' ほか' + (l.length - 1) + 'つ' : '') + ' ›' : '';
  }
  var srcMenu = document.createElement('div'), srcList = [];
  srcMenu.className = 'pop menu'; srcMenu.id = 'srcMenu';
  document.body.appendChild(srcMenu);
  srcMenu.addEventListener('click', function (e) {
    var b = e.target.closest('[data-src]'); if (!b) return;
    App.toolbar.closePops();
    openFrom(srcList[+b.dataset.src]);
  });
  function openSource(n) {
    var l = sourcesOf(n);
    if (l.length < 2) { if (l[0]) openFrom(l[0]); return; }
    srcList = l;
    srcMenu.innerHTML = '<div class="mhead">どの切り抜きの、元のページを開きますか？</div>' + l.map(function (f, i) {
      return '<button class="item" data-src="' + i + '">「' + esc(f.name) + '」' + esc(f.page) + 'ページ</button>';
    }).join('');
    App.toolbar.showPop(srcMenu, chip.offsetWidth ? chip : $('moreBtn'));
  }
  async function openFrom(f) {
    if (SCRAP_APP) { askOriginal(f); return; }
    if (f.app === 'note') { App.setStatus('このページは、手書きノートの「' + f.name + '」' + f.page + 'ページから入れました'); return; }
    var b = await Store.getBook(f.book);
    if (!b) { App.setStatus('元の本（「' + f.name + '」' + f.page + 'ページ）は、いまの本棚にありません'); return; }
    Library.open(f.book, f.page);
  }
  /* 元のPDFを、ほかのアプリ（Googleドライブ・Chrome）で開く（スクラップブックのアプリで使う）
     iPadでは googledrive:// と googlechromes:// のリンクで、そのアプリを起動できる。
     どちらもページの番号は受け取れないので、開くページは画面に大きく出しておく。
     Driveのファイル: 読書ノートの本は from.book の「d:<id>」、手書きノートのPDFは from.drive。
     分からない・消えているときは、名前か中身が同じPDFを探す（findSource）。1つに決まらなければ、Driveの検索の画面を開く */
  var IPAD = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  var od = null, odTok = 0;
  function odClose() { odTok++; if (od) od.classList.remove('open'); }
  function odShow(f, url, text, id) { // id: 1つに決まったファイル（アプリの中でも見られる）
    if (!od) {
      od = document.createElement('div'); od.id = 'srcDlg';
      od.innerHTML = '<div class="box" role="dialog" aria-modal="true" aria-label="元のPDFを開く"><strong>元のPDFを開きますか？</strong>' +
        '<p class="od-src"></p><p class="od-note"></p><div class="od-acts"></div><button class="btn od-x">やめる</button></div>';
      document.body.appendChild(od);
      od.addEventListener('click', function (e) {
        if (e.target === od || e.target.closest('.od-x')) odClose();
        else if (e.target.closest('.od-view')) { var v = od.view; odClose(); SrcView.open(v.f, v.id); }
        else if (e.target.closest('a')) setTimeout(odClose, 600); // 戻ってきたときに、開いたままにしない
      });
      document.addEventListener('keydown', function (e) { if (e.key === 'Escape') odClose(); });
    }
    od.querySelector('.od-src').innerHTML = '「' + esc(f.name) + '」の <b>' + esc(f.page) + 'ページ</b>';
    od.querySelector('.od-note').textContent = text;
    var here = !!(id && window.SrcView), on = here ? '' : ' on';
    od.view = here ? { f: f, id: id } : null;
    var bare = url.replace(/^https:\/\//, '');
    od.querySelector('.od-acts').innerHTML = !url ? '' : (here ? '<button class="btn on od-view">' + esc(f.page) + 'ページを、ここで見る</button>' : '') + (IPAD
      ? '<a class="btn' + on + '" href="' + esc('googledrive://' + url) + '">Googleドライブで開く</a><a class="btn" href="' + esc('googlechromes://' + bare) + '">Chromeで開く</a>' +
        '<a class="od-web" href="' + esc(url) + '" target="_blank" rel="noopener">どちらも開かないときは、ここから</a>'
      : '<a class="btn' + on + '" href="' + esc(url) + '" target="_blank" rel="noopener">Googleドライブで開く</a>');
    od.classList.add('open');
  }
  /* 元のPDFを、Driveで探す → { id, name } か { id: '', many: 同じ名前がいくつもある }
     ファイルの名前を変えても id は変わらないが、id が分からない切り抜きや、同期（OneDriveなど）で
     別のファイルに作り直されて id が変わることがある。そのときは中身の指紋で探すので、名前が変わっていても見つかる。
     見つけた id と指紋は、この端末に覚えておく（localStorage「dk:src」）。次からは、中身が変わったあとでも開ける */
  function srcMemo() { try { return JSON.parse(localStorage.getItem('dk:src')) || {}; } catch (e) { return {}; } }
  async function findSource(f, token, slow) {
    var key = f.book || '', known = srcMemo()[key] || {}, sha = (/^strokes:pdf:([0-9a-f]{64})$/.exec(key) || [])[1] || '';
    var fp = { sha: sha, md5: [known.md5, f.md5].filter(Boolean) };
    function got(x) {
      if (sha || /^d:/.test(key)) { var m = srcMemo(); m[key] = { id: x.id, md5: x.md5Checksum || '' }; try { localStorage.setItem('dk:src', JSON.stringify(m)); } catch (e) {} }
      return { id: x.id, name: x.name };
    }
    var ids = [f.drive, /^d:/.test(key) ? key.slice(2) : '', known.id].filter(function (x, i, l) { return x && l.indexOf(x) === i; });
    for (var i = 0; i < ids.length; i++) {
      try {
        var m = await DriveX.meta(ids[i], token, 'id,name,trashed,md5Checksum');
        if (!m.trashed) return got(m);
        if (m.md5Checksum) fp.md5.push(m.md5Checksum); // ゴミ箱の中なら、中身の指紋はまだ分かる
      } catch (e) { if (e.status !== 404) throw e; }
    }
    if (sha) fp.md5 = fp.md5.concat(await DriveX.bakedMd5(sha, token));
    var same = function (x) { return DriveX.samePdf(x, fp); };
    var l = await DriveX.findPdfs(f.name, token), hit = l.filter(same)[0];
    if (!hit && (sha || fp.md5.length)) { slow(); hit = (await DriveX.findByPrint(fp, token))[0]; }
    if (!hit && l.length === 1) hit = l[0];
    return hit ? got(hit) : { id: '', many: l.length > 1 };
  }
  async function askOriginal(f) {
    var tok = ++odTok, id = '', now = '';
    var view = function (x) { return 'https://drive.google.com/file/d/' + encodeURIComponent(x) + '/view'; };
    var PAGE = '1ページ目から開くので、' + f.page + 'ページまでめくってください。';
    odShow(f, '', 'Driveで探しています…');
    var url = '', text = PAGE, asked = false;
    try {
      var token = await GAuth.ensure();
      if (token) {
        var r = await findSource(f, token, function () {
          if (tok === odTok) odShow(f, '', '名前が変わっているかもしれないので、同じ中身のPDFを探しています…');
        });
        asked = true; id = r.id;
        if (r.many) { url = 'https://drive.google.com/drive/search?q=' + encodeURIComponent(f.name); text = '同じ名前のPDFがいくつかあるので、Driveの検索の画面を開きます。' + PAGE; }
        if (id && r.name && Library.bare(r.name).normalize() !== f.name.normalize()) now = 'いまの名前は「' + Library.bare(r.name) + '」です。';
      }
    } catch (e) { console.error(e); if (e.status === 401) GAuth.invalidate(); }
    if (tok !== odTok) return; // 待っている間に閉じた
    if (id) { url = view(id); text = now + text; }
    else if (!url) text = asked ? '元のPDFが、Googleドライブに見つかりませんでした（Driveに置いていないか、消したか、中身も名前も変わった可能性があります）。'
      : 'Googleドライブを調べられませんでした。通信とログインを確かめて、もう一度お試しください。';
    if (id && window.SrcView) text = now + '「ここで見る」は、このアプリの中で' + f.page + 'ページから開きます。ほかのアプリでは、1ページ目から開きます。';
    odShow(f, url, text, id);
  }
  App.on('close', odClose);
  // 右下に、いまのページの出典を出す（押すと元の本へ）
  var chip = $('srcChip');
  function showSource() {
    var t = sourceText(S.page);
    chip.hidden = !t;
    if (t) chip.textContent = t;
  }
  App.on('page', showSource); App.on('open', showSource); App.on('layout', showSource);
  App.on('close', function () { chip.hidden = true; });
  chip.addEventListener('click', function () { openSource(S.page); });

  /* ---------- ページを入れる ---------- */
  function small(canvas) {
    var w = 240, h = Math.round(w * canvas.height / canvas.width), c = document.createElement('canvas');
    c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0, w, h);
    var url = c.toDataURL('image/jpeg', 0.75); c.width = c.height = 0;
    return url;
  }
  /* 切り抜き（cut: そのページの中の四角。ページに対する割合 { x, y, w, h }）
     スクラップブックには、元のページと同じ大きさの白い紙を作り、切り抜いた絵を、元の大きさのまま、まん中（box）に貼る。
     書き込みは四角の中だけを、付箋は四角の中にあるものを、貼った所へ移して写す。
     貼ったあとは、スクラップブックの中で動かしたり、大きさを変えたり、回したりできる（editPiece） */
  var r4 = function (v) { return Math.round(v * 1e4) / 1e4; };
  // 四角 a の中の点を、四角 b の同じ場所へ
  function mapPt(p, a, b) { return [r4((p[0] - a.x) / a.w * b.w + b.x), r4((p[1] - a.y) / a.h * b.h + b.y), p[2]]; }
  // 線を四角 r の中だけに切る（はみ出した所で切れて、いくつかの線に分かれる）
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
  // cut の中の書き込みを、box の所へ（大きさは変えない）
  function pieceStrokes(list, cut, box) {
    var out = [];
    list.forEach(function (s) {
      if (!s || s.tool === 'image' || !Array.isArray(s.points) || !s.points.length) return;
      clipPts(s.points, cut).forEach(function (run) {
        var y = clone(s); delete y.link;
        y.points = run.map(function (p) { return mapPt(p, cut, box); });
        out.push(y);
      });
    });
    return out;
  }
  function pieceNotes(list, cut, box) {
    return list.filter(function (t) { return t.x >= cut.x && t.x <= cut.x + cut.w && t.y >= cut.y && t.y <= cut.y + cut.h; }).map(function (t) {
      var y = clone(t), p = mapPt([t.x, t.y], cut, box);
      y.id = App.nid(); y.x = p[0]; y.y = p[1];
      return y;
    });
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
  // 開いている本の pages（ページ番号の並び）を、スクラップブック sid に写す。cut があれば、そのページの一部だけ
  async function add(sid, pages, cut) {
    if (adding || !S.hasFile || S.kind !== 'book' || !pages.length) return;
    adding = true;
    try {
      App.flushSave();
      var rec = await Store.getBook(sid);
      if (!rec) return;
      var ann = (await Store.getAnn(sid)) || { version: 1, pages: {} };
      if (!ann.pages) ann.pages = {};
      var base = (rec.items || []).length, fresh = [], thumb = rec.thumb || '', dn = 0;
      var from = { book: S.key, name: Library.bare(S.name) }, bk = await Store.getBook(S.key), md5 = (bk && bk.md5) || '';
      App.setStatus(cut ? '切り抜いています…' : 'スクラップブックに入れています…');
      for (var i = 0; i < pages.length; i++) {
        var n = pages[i], cap = await App.capturePage(n, cut ? Math.min(3600, PX / Math.max(cut.w, cut.h)) : PX);
        var pic = cap.canvas, pw = cap.w, ph = cap.h;
        if (cut) { pic = cutCanvas(cap.canvas, cut); cap.canvas.width = cap.canvas.height = 0; } // 紙の大きさ（pw, ph）は元のページのまま
        var buf = await (await Source.canvasBlob(pic, 'image/jpeg', 0.85)).arrayBuffer();
        if (!thumb && !base && !i) thumb = small(pic);
        pic.width = pic.height = 0;
        var pid = Source.rid('p'), now = Date.now();
        await Store.putPage({ id: pid, scrap: sid, data: buf, w: pw, h: ph, at: now });
        var item = { id: pid, w: Math.round(pw * 100) / 100, h: Math.round(ph * 100) / 100,
          from: { book: from.book, name: from.name, page: n }, at: now };
        if (md5) item.from.md5 = md5; // 名前や置き場所が変わっても、元のPDFを中身で探せるように
        var box = null;
        if (cut) {
          item.cut = { x: r4(cut.x), y: r4(cut.y), w: r4(cut.w), h: r4(cut.h) };
          box = item.box = { x: r4((1 - cut.w) / 2), y: r4((1 - cut.h) / 2), w: r4(cut.w), h: r4(cut.h) };
        }
        fresh.push(item);
        // 並べ替え・削除をしたあと（layout がある）なら、その並びの最後に足す
        if (Array.isArray(ann.layout) && ann.layout.length) { ann.layout.push({ src: base + fresh.length }); dn = ann.layout.length; }
        else dn = base + fresh.length;
        var st = cut ? pieceStrokes(S.strokes[n] || [], cut, box) :
          (S.strokes[n] || []).filter(function (x) { return x.tool !== 'image'; }).map(function (x) { var y = clone(x); delete y.link; return y; });
        var nt = cut ? pieceNotes(S.notes[n] || [], cut, box) : (S.notes[n] || []).map(function (x) { var y = clone(x); y.id = App.nid(); return y; });
        if (st.length) ann.pages[dn] = st; else delete ann.pages[dn];
        if (nt.length) { ann.notes = ann.notes || {}; ann.notes[dn] = nt; } else if (ann.notes) delete ann.notes[dn];
      }
      await Store.putAnn(sid, ann);
      await Store.patchBook(sid, function (r) {
        return { items: (r.items || []).concat(fresh), pages: dn, dirty: true, editedAt: Date.now(), thumb: r.thumb || thumb || undefined };
      });
      App.setStatus((cut ? n + 'ページの一部を切り抜いて、' : '') + '「' + rec.name + '」に入れました（' + (pages.length > 1 ? pages.length + 'ページ・' : '') + '全部で' + dn + 'ページ）。スクラップブックのアプリで見られます');
      touched(sid);
    } catch (e) {
      console.error(e);
      App.setStatus('スクラップブックに入れられませんでした（端末の空きが足りない可能性があります）');
    } finally { adding = false; }
  }

  /* ---------- どのスクラップブックに入れるかを選ぶ ---------- */
  function label(p) { return p.length > 1 ? p[0] + '・' + p[1] + 'ページ目' : p[0] + 'ページ目'; }
  // 「ページ全体」か「一部を切り抜く」か（前に選んだほうを、この端末に覚えておく）
  var cutMode = false, canCut = false;
  try { cutMode = localStorage.getItem('dk:ui:scrapCut') === '1'; } catch (e) {}
  async function pick(pages, anchor) {
    if (!S.hasFile || S.kind !== 'book') return;
    var seg = '', mode = '';
    canCut = !pages; // 上のボタン・全画面の帯から開いたときだけ（ページ一覧からはページ全体）
    if (canCut) mode = '<div class="mseg" id="scrapMode"><button data-mode="page">ページ全体</button><button data-mode="cut">一部を切り抜く</button></div>';
    if (!pages) {
      pages = [S.page];
      var m = S.spread ? App.stillPage() : 0;
      if (m) {
        var lo = Math.min(S.page, m), hi = Math.max(S.page, m);
        seg = '<div class="mseg" id="scrapSeg">' +
          '<button data-pg="' + lo + '">' + lo + 'ページ</button><button data-pg="' + hi + '">' + hi + 'ページ</button>' +
          '<button data-pg="' + lo + ',' + hi + '">両方</button></div>';
      }
    }
    sel = pages;
    await paintMenu(mode, seg);
    App.toolbar.showPop(menu, anchor || $('scrapBtn'));
    // スクラップブックのアプリで作った・名前を変えたものも出すように、しばらくDriveを見ていなければ取りこんで描き直す
    if (window.Sync && Sync.pullSoon) Sync.pullSoon(60000, function () {
      if (menu.classList.contains('open')) paintMenu(mode, seg).catch(function (e) { console.error(e); });
    });
  }
  async function paintMenu(mode, seg) {
    var all = await list();
    menu.innerHTML = '<div class="mhead" id="scrapHead"></div>' + mode + seg +
      '<div class="mnote" id="scrapCutHint">入れる先を選んだら、切り抜きたい所を、ペンで角から角へ引っぱって囲みます</div>' +
      all.map(function (b) {
        return '<button class="item" data-sid="' + esc(b.id) + '">' + esc(b.name) + '<small>' + (b.pages != null ? b.pages : b.items ? b.items.length : 0) + 'ページ</small></button>';
      }).join('') +
      (all.length ? '<div class="mline"></div>' : '') +
      '<button class="item" data-new="1">＋ 新しいスクラップブックを作って入れる</button>';
    markSel();
  }
  function cutting() { return canCut && cutMode; }
  function markSel() {
    var h = $('scrapHead'), c = cutting();
    if (h) h.textContent = c ? 'ページの一部を切り抜いて、スクラップブックに入れる' : label(sel) + 'を、スクラップブックに入れる';
    menu.querySelectorAll('[data-pg]').forEach(function (b) { b.classList.toggle('on', b.dataset.pg === sel.join(',')); });
    menu.querySelectorAll('[data-mode]').forEach(function (b) { b.classList.toggle('on', (b.dataset.mode === 'cut') === c); });
    var sg = $('scrapSeg'); if (sg) sg.hidden = c;
    $('scrapCutHint').hidden = !c;
  }
  function into(sid) { if (cutting()) startCut(sid); else add(sid, sel.slice()); }
  menu.addEventListener('click', async function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mode) {
      cutMode = b.dataset.mode === 'cut';
      try { localStorage.setItem('dk:ui:scrapCut', cutMode ? '1' : '0'); } catch (er) {}
      markSel(); return;
    }
    if (b.dataset.pg) { sel = b.dataset.pg.split(',').map(Number); markSel(); return; }
    if (b.dataset.sid) { App.toolbar.closePops(); into(b.dataset.sid); return; }
    if (b.dataset.new) {
      App.toolbar.closePops();
      var id = await create();
      if (id) into(id);
    }
  });

  /* ---------- 一部を切り抜く ----------
     ペンを紙に当てた所から、離さずに引っぱって、離した所までの四角を切り抜く（指はいつもどおり、めくる・動かす）。
     ペンの動きは app.js から hooks.penGrab で受け取る（見開きのもう片方のページでも、ペンが触れたページで切り抜く） */
  var cutBar = $('cutBar'), cutBox = $('cutBox'), cutSid = null, cg = null;
  async function startCut(sid) {
    var rec = await Store.getBook(sid); if (!rec || !S.hasFile || S.kind !== 'book') return;
    cutSid = sid;
    $('cutText').textContent = '「' + rec.name + '」に入れる所を、ペンで角から角へ引っぱって囲んでください';
    cutBar.hidden = false;
    document.body.classList.add('cutting');
    if (window.Quick) Quick.hideTray(true);
    App.hooks.penGrab = grab;
  }
  function endCut() {
    cutSid = null; cg = null;
    if (App.hooks.penGrab === grab) App.hooks.penGrab = null;
    cutBar.hidden = true; cutBox.hidden = true; cutBox.classList.remove('done');
    document.body.classList.remove('cutting');
  }
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }
  function cutRect(g) {
    var x0 = clamp01(Math.min(g.a[0], g.b[0])), x1 = clamp01(Math.max(g.a[0], g.b[0]));
    var y0 = clamp01(Math.min(g.a[1], g.b[1])), y1 = clamp01(Math.max(g.a[1], g.b[1]));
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
      if (App.hooks.penGrab === grab) App.hooks.penGrab = null;
      cutBox.classList.add('done');
      setTimeout(endCut, 450);
      add(sid, [g.n], r);
    }
  };
  $('cutCancel').addEventListener('click', function () { endCut(); App.setStatus('切り抜きをやめました'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && cutSid) endCut(); });
  App.on('open', endCut); App.on('close', endCut);
  $('scrapBtn').addEventListener('click', function (e) { pick(null, e.currentTarget); });

  /* ---------- ページを白黒にする（スクラップブックの中で、ページごとに） ----------
     ページの絵だけを白黒にする。書き込み・付箋は上に重ねて描くので、色のまま。
     記録は items の bw（Driveの scrap.json にも入るので、ほかの端末でも白黒になる） */
  function itemAt(n) {
    if (!S.hasFile || S.kind !== 'scrap') return null;
    var e = App.pageEntry(n); return e ? curItems[e.src - 1] || null : null;
  }
  function isBw(n) { var it = itemAt(n), l = it ? Source.pieces(it) : []; return l.length > 0 && l.every(function (q) { return q.bw; }); }
  async function setBw(n, on) {
    var it = itemAt(n); if (!it) return;
    var sid = S.key, id = it.id;
    // 切り抜きをいくつか並べたページでは、全部まとめて
    var mark = function (q) { if (on) q.bw = true; else delete q.bw; };
    [it].concat(it.more || []).forEach(mark);
    await Store.patchBook(sid, function (r) {
      return { items: (r.items || []).map(function (x) {
        if (x.id !== id) return x;
        var y = clone(x); [y].concat(y.more || []).forEach(mark); return y;
      }), dirty: true, editedAt: Date.now() };
    });
    touched(sid);
    App.repaint(n);
    App.setStatus(n + 'ページ目を' + (on ? '白黒にしました（書き込み・付箋の色はそのまま）' : 'カラーに戻しました'));
    markBw();
  }
  function shownPages() {
    var a = [S.page], m = S.spread ? App.stillPage() : 0;
    if (m) a.push(m);
    return a.sort(function (x, y) { return x - y; });
  }
  // 「その他」と全画面の帯のボタン。見えているページが1枚ならすぐ切りかえ、見開きなら選ぶ
  var bwMenu = document.createElement('div');
  bwMenu.className = 'pop menu'; bwMenu.id = 'bwMenu';
  document.body.appendChild(bwMenu);
  function markBw() {
    var one = shownPages().length === 1, b = $('bwBtn'), t = $('trayBw');
    if (b) {
      b.classList.toggle('check', one);
      b.setAttribute('aria-pressed', one && isBw(S.page) ? 'true' : 'false');
      b.firstChild.nodeValue = one ? 'このページを白黒に' : 'ページを白黒に…';
    }
    if (t) t.classList.toggle('on', one && isBw(S.page));
    bwMenu.querySelectorAll('[data-bw]').forEach(function (x) { x.setAttribute('aria-pressed', isBw(+x.dataset.bw) ? 'true' : 'false'); });
  }
  function bwPick(anchor) {
    if (!S.hasFile || S.kind !== 'scrap') return;
    var ps = shownPages();
    if (ps.length === 1) { setBw(ps[0], !isBw(ps[0])); return; }
    bwMenu.innerHTML = '<div class="mhead">白黒にするページ（書き込みの色はそのまま）</div>' +
      ps.map(function (n) { return '<button class="item check" data-bw="' + n + '">' + n + 'ページ</button>'; }).join('');
    markBw();
    App.toolbar.showPop(bwMenu, anchor);
  }
  bwMenu.addEventListener('click', function (e) {
    var b = e.target.closest('[data-bw]'); if (!b) return;
    var n = +b.dataset.bw; setBw(n, !isBw(n));
  });
  $('bwBtn').addEventListener('click', function (e) {
    if (shownPages().length === 1) { App.toolbar.closePops(); }
    bwPick($('moreBtn'));
  });
  $('moreBtn').addEventListener('click', markBw);
  App.on('page', markBw); App.on('open', markBw);

  /* ---------- 切り抜きを動かす・大きさを変える・回す（スクラップブックの中で） ----------
     「タッチ」の道具で触れると選べて、そのまま 1本指で移動・2本指（または角）で大きさ・2本指のひねり（または上の丸）で向き。
     まわりをたたくと終わり。指を離すたびに保存し、「元に戻す」で1回ずつ戻せる。
     切り抜きの上の書き込み・付箋も一緒に動く（選んだときに、切り抜きの上にあったもの）。
     記録は box（紙に対する割合。回す前の四角）と rot（まん中を軸に、右回りの度。0 のときは持たない）。
     選んでいる間は、紙の絵を隠して、切り抜きの絵（pv）を動かして見せる */
  function isPiece(n) { return !!topPiece(n); }
  // そのページの、動かせる切り抜き（ページ全体を写した絵は動かせない）。x, y があれば、その場所にあるもの。重なっていたら、いちばん上
  function topPiece(n, x, y) {
    var it = itemAt(n);
    return it ? Source.pieces(it).filter(function (q) { return q.box && (x === undefined || onPiece(it, q, x, y, it.w * 0.01)); }).pop() || null : null;
  }
  var pe = null, pd = null, peEl = $('pieceEd'), peBox = peEl.querySelector('.pe-box'), peBar = $('pieceBar');
  var RAD = Math.PI / 180, leftAt = -1e9, pickedAt = -1e9, leaveP = Promise.resolve();
  function norm(a) { a = Math.round((a % 360 + 360) % 360 * 10) / 10; return a >= 360 ? 0 : a; }
  function snapRot(a) { var q = Math.round(a / 90) * 90; return norm(Math.abs(a - q) < 4 ? q : a); } // まっすぐの近くでは、ぴたっと合わせる
  function setPos(q, box, rot) { q.box = box; if (rot) q.rot = rot; else delete q.rot; }
  function rbox(b) { return { x: r4(b.x), y: r4(b.y), w: r4(b.w), h: r4(b.h) }; }
  // 紙の上の点（割合）が、切り抜きの上か。it: 紙の大きさ、pad: ゆとり（紙の単位）
  function onPiece(it, q, x, y, pad) {
    var b = q.box, a = -(q.rot || 0) * RAD, dx = (x - b.x - b.w / 2) * it.w, dy = (y - b.y - b.h / 2) * it.h;
    return Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= b.w * it.w / 2 + pad && Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= b.h * it.h / 2 + pad;
  }
  // 回した切り抜きを囲む、まっすぐな四角の半分の大きさ（割合）
  function half(b, rot, it) {
    var c = Math.abs(Math.cos(rot * RAD)), s = Math.abs(Math.sin(rot * RAD)), w = b.w * it.w / 2, h = b.h * it.h / 2;
    return [(w * c + h * s) / it.w, (w * s + h * c) / it.h];
  }
  // 紙からはみ出さないように、まん中の位置をおさえる（紙より大きいときは、まん中へ）
  function fitBox(b, rot, it) {
    var e = half(b, rot, it), ex = Math.min(0.5, e[0]), ey = Math.min(0.5, e[1]);
    return { x: Math.max(ex, Math.min(1 - ex, b.x + b.w / 2)) - b.w / 2, y: Math.max(ey, Math.min(1 - ey, b.y + b.h / 2)) - b.h / 2, w: b.w, h: b.h };
  }
  function insideBox(b, rot, it) {
    var e = half(b, rot, it), x = b.x + b.w / 2, y = b.y + b.h / 2, t = 1e-4;
    return x - e[0] >= -t && x + e[0] <= 1 + t && y - e[1] >= -t && y + e[1] <= 1 + t;
  }
  // 紙 A の場所 a { box, rot } にある点を、紙 B の場所 b の、切り抜きの同じ所へ
  function mover(a, A, b, B) {
    var p = a.box, q = b.box, k = q.w * B.w / (p.w * A.w), t = ((b.rot || 0) - (a.rot || 0)) * RAD, c = Math.cos(t) * k, s = Math.sin(t) * k;
    return function (pt) {
      var x = (pt[0] - p.x - p.w / 2) * A.w, y = (pt[1] - p.y - p.h / 2) * A.h;
      return [App.r4(q.x + q.w / 2 + (x * c - y * s) / B.w), App.r4(q.y + q.h / 2 + (x * s + y * c) / B.h), pt[2]];
    };
  }
  function moveStroke(s, f, k) { // f: mover、k: 太さの倍率
    var y = clone(s); delete y.link; // 見開きの反対のページに続いていた線も、動かしたらつながりを切る
    y.points = s.points.map(f);
    y.width = Math.round(Math.max(0.5, Math.min(200, (+s.width || 4) * k)) * 100) / 100;
    return y;
  }
  function moveNote(t, f, k) { // 付箋は、文字が読めるように向きを変えない
    var y = clone(t), p = f([t.x, t.y]), tk = +t.k >= 0.5 && +t.k <= 2 ? +t.k : 1;
    y.x = p[0]; y.y = p[1];
    tk = Math.max(0.5, Math.min(2, Math.round(tk * k * 20) / 20));
    if (tk === 1) delete y.k; else y.k = tk;
    return y;
  }
  /* その線は、どの切り抜きの上に書いたものか（なければ null）。線に沿って点を取り、いちばん多く乗っている切り抜き（同じなら上のもの）。
     まっすぐなマーカーは両端の2点しか記録がないので、間も調べる。太さのぶん、ふちから少し出ていても乗っているとみなす */
  function strokeOwner(it, s) {
    if (!s || s.tool === 'image' || !s.points || !s.points.length) return null;
    var P = s.points, pad = it.w * 0.01 + (+s.width || 4) * (s.tool === 'highlighter' ? 5 : 1) * it.w / 2000, T = [], i, j;
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    P.forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); });
    if (P.length === 1) T.push(P[0]);
    for (i = 1; i < P.length; i++) {
      var a = P[i - 1], b = P[i], k = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.008));
      for (j = 0; j < k; j++) T.push([a[0] + (b[0] - a[0]) * (j + 0.5) / k, a[1] + (b[1] - a[1]) * (j + 0.5) / k]);
    }
    var best = null, top = 0.4;
    Source.pieces(it).filter(function (q) { return q.box; }).reverse().forEach(function (q) {
      var on = T.filter(function (p) { return onPiece(it, q, p[0], p[1], pad); }).length / T.length;
      if (onPiece(it, q, (x0 + x1) / 2, (y0 + y1) / 2, 0)) on = Math.max(on, 0.5); // 丸で囲んだ線など
      if (on > top + 1e-6) { top = on; best = q; }
    });
    return best;
  }

  async function editPiece(n, p, held) { // p: どの切り抜きか（省くと、いちばん上）。held: 触れた指でそのままつかむ
    if (pe) donePiece();
    if (!held && App.busy()) return;
    await leaveP;
    if (pe || ca || !isPiece(n)) return;
    if (!App.focusPage(n)) { // 見えていないページ: そのページへ行ってから
      App.goPage(n);
      await new Promise(function (r) { setTimeout(r, 450); });
      if (S.page !== n || !isPiece(n)) return;
    }
    App.toolbar.closePops();
    if (window.Quick) Quick.hideTray(true);
    var it = itemAt(S.page), ps = Source.pieces(it);
    if (!p || ps.indexOf(p) < 0) p = topPiece(S.page);
    var pn = S.page, key = S.key, ims = await Promise.all(ps.map(function (q) { return Source.pageImage(q.id, !!q.bw); }));
    if (S.page !== pn || S.key !== key || pe || ca || !S.hasFile) return;
    var b0 = clone(p.box), r0 = p.rot || 0, st0 = (S.strokes[pn] || []).slice(), nt0 = (S.notes[pn] || []).slice();
    pe = { n: pn, it: it, p: p, ps: ps, ims: ims, b0: b0, r0: r0, b: clone(b0), r: r0, st0: st0, nt0: nt0,
      sb: b0, sr: r0, ss: st0, sn: nt0, // 最後に保存したときの様子
      selS: st0.map(function (s) { return strokeOwner(it, s) === p; }),
      selN: nt0.map(function (t) { return topPiece(pn, t.x, t.y) === p; }) };
    // 切り抜きの絵を、紙の絵の代わりに見せる
    var pv = document.createElement('canvas'); pv.id = 'piecePv';
    App.wrap.insertBefore(pv, $('ink'));
    pe.pv = pv;
    $('pdfc').style.visibility = 'hidden';
    var hp = $('hipdf'); if (hp) hp.style.visibility = 'hidden';
    peEl.hidden = false; peBar.hidden = false;
    peNew.hidden = ps.length < 2;
    document.body.classList.add('piece-on');
    drawPiece();
  }
  var drawT = 0;
  function drawSoon() { if (!drawT) drawT = requestAnimationFrame(function () { drawT = 0; drawPiece(); }); }
  function drawPiece() {
    if (drawT) { cancelAnimationFrame(drawT); drawT = 0; }
    if (!pe) return;
    var b = pe.b, pv = pe.pv, r = App.wrap.getBoundingClientRect();
    var d = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(9e6 / Math.max(1, r.width * r.height)));
    var W = Math.max(1, Math.round(r.width * d)), H = Math.max(1, Math.round(r.height * d));
    if (pv.width !== W || pv.height !== H) { pv.width = W; pv.height = H; }
    var x = pv.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    Source.drawPieces(x, pe.ps.map(function (q) { return q === pe.p ? { box: b, rot: pe.r } : q; }), pe.ims, W, H);
    peBox.style.left = (b.x * 100) + '%'; peBox.style.top = (b.y * 100) + '%';
    peBox.style.width = (b.w * 100) + '%'; peBox.style.height = (b.h * 100) + '%';
    peBox.style.transform = pe.r ? 'rotate(' + pe.r + 'deg)' : '';
    if (!pd) { // 回す丸が画面の外に出るときは、反対側に付ける
      var a = pe.r * RAD, hh = b.h * r.height / 2 + 40, hx = r.left + (b.x + b.w / 2) * r.width + Math.sin(a) * hh, hy = r.top + (b.y + b.h / 2) * r.height - Math.cos(a) * hh;
      var sr = App.stage.getBoundingClientRect();
      peBox.classList.toggle('low', hx < sr.left + 14 || hx > sr.right - 14 || hy < sr.top + 14 || hy > sr.bottom - 14);
      // 上のボタンの帯に隠れるときは、帯を下に出す
      var e = half(b, pe.r, pe.it)[1] * r.height, m = r.top + (b.y + b.h / 2) * r.height;
      peBar.classList.toggle('down', m - e < 66 && m + e < window.innerHeight - 150);
    }
    var deg = Math.round(pe.r > 180 ? pe.r - 360 : pe.r);
    $('pieceSize').textContent = Math.round(b.w / pe.p.cut.w * 100) + '%' + (deg ? '・' + deg + '°' : '');
    // 書き込み・付箋も一緒に
    var n = pe.n;
    if (samePos(b, pe.r, pe.b0, pe.r0)) { S.strokes[n] = pe.st0.slice(); S.notes[n] = pe.nt0.slice(); }
    else {
      var f = mover({ box: pe.b0, rot: pe.r0 }, pe.it, { box: b, rot: pe.r }, pe.it), k = b.w / pe.b0.w;
      S.strokes[n] = pe.st0.map(function (s, i) { return pe.selS[i] ? moveStroke(s, f, k) : s; });
      S.notes[n] = pe.nt0.map(function (t, i) { return pe.selN[i] ? moveNote(t, f, k) : t; });
    }
    if (!S.notes[n].length) delete S.notes[n];
    App.drawInk();
  }
  function samePos(a, r, b, s) { return r === s && ['x', 'y', 'w', 'h'].every(function (k) { return Math.abs(a[k] - b[k]) < 1e-4; }); }
  // 「元に戻す」の記録。strokes, notes: 動かす前の書き込み・付箋、to: 動かしたあとの付箋
  function pushMove(n, q, box, rot, strokes, notes, to) {
    App.pushUndo(n);
    var u = S.undo[S.undo.length - 1];
    u.strokes = strokes.slice();
    u.ext = { id: q.id, box: box, rot: rot, notes: notes.filter(function (t) { return to.indexOf(t) < 0; }).map(function (t) { return { id: t.id, x: t.x, y: t.y, k: t.k }; }) };
  }
  // 指を離すたびに: 変わっていれば保存する（選んだまま）
  function keepPiece() {
    var p = pe; if (!p) return;
    drawPiece();
    if (samePos(p.b, p.r, p.sb, p.sr)) return;
    var box = rbox(p.b), rot = p.r;
    pushMove(p.n, p.p, p.sb, p.sr, p.ss, p.sn, S.notes[p.n] || []);
    setPos(p.p, box, rot);
    p.b = clone(box); p.sb = box; p.sr = rot; p.ss = S.strokes[p.n].slice(); p.sn = (S.notes[p.n] || []).slice(); p.dirty = true;
    App.commit(p.n);
    patchItems(S.key, function (items) { setBox(items, p.p.id, box, rot); }).catch(saveErr);
  }
  function saveErr(e) { console.error(e); App.setStatus('切り抜きの場所を保存できませんでした（端末の空きが足りない可能性があります）'); }
  // 「元に戻す」「やり直す」（app.js の applySnapshot から）。今の様子を返す
  App.hooks.pieceUndo = function (x) {
    var q = Source.pics(curItems).filter(function (y) { return y.id === x.id; })[0];
    if (!q || S.kind !== 'scrap') return null;
    var now = { id: x.id, box: q.box, rot: q.rot || 0, notes: [] };
    x.notes.forEach(function (o) {
      Object.keys(S.notes).forEach(function (n) { S.notes[n].forEach(function (t) {
        if (t.id !== o.id) return;
        now.notes.push({ id: t.id, x: t.x, y: t.y, k: t.k });
        t.x = o.x; t.y = o.y; if (o.k === undefined) delete t.k; else t.k = o.k;
      }); });
    });
    setPos(q, x.box, x.rot);
    patchItems(S.key, function (items) { setBox(items, x.id, x.box, x.rot); }).catch(saveErr);
    return now;
  };
  App.on('beforeUndo', function () { donePiece(); });
  // 選ぶのをやめる。戻り値: 紙の絵を元どおり見せる
  function leavePiece() {
    var pv = pe.pv;
    pe = null; pd = null; leftAt = performance.now();
    peEl.hidden = true; peBar.hidden = true; peEl.classList.remove('held');
    document.body.classList.remove('piece-on');
    return function () {
      if (pv.parentNode) pv.remove();
      if (pe) return; // もう次の切り抜きを選んでいる
      $('pdfc').style.visibility = ''; var hp = $('hipdf'); if (hp) hp.style.visibility = '';
    };
  }
  function donePiece() {
    var p = pe; if (!p) return leaveP;
    keepPiece();
    var show = leavePiece(), c = $('pdfc');
    if (!p.dirty) { show(); return leaveP; }
    // 動かしたあとの絵を、先に紙へ写しておく（すぐ書き始めたり、めくったりしても、前の絵が出ないように）
    if (S.page === p.n && c.width) c.getContext('2d').drawImage(p.pv, 0, 0, c.width, c.height);
    show();
    return (leaveP = Promise.resolve(App.repaint(p.n)).catch(function () {}));
  }

  /* 指の動き。pd: つかんでいる最中 { id, h（どこをつかんだか。'' は中）, a（1本目の始めの位置）, a1（今）, id2, c, c1（2本目）, r（紙の四角）, b, rot（始めの様子） } */
  var HOLD = 500;
  function grabAt(id, h, x, y, t0) {
    pd = { id: id, h: h, a: [x, y], a1: [x, y], id2: null, r: App.wrap.getBoundingClientRect(), b: clone(pe.b), rot: pe.r, t0: t0 || performance.now(), moved: false };
    var g = pd;
    if (!h) g.holdT = setTimeout(function () { // 動かさずに長押し: 元の資料を開くボタン
      if (pd !== g || g.moved || g.id2 !== null) return;
      donePiece(); holdAsk(x, y);
    }, Math.max(0, HOLD - (performance.now() - g.t0)));
  }
  peEl.addEventListener('pointerdown', function (e) {
    if (!pe || pd) return;
    e.preventDefault();
    var h = e.target.closest('.pe-h');
    grabAt(e.pointerId, h ? h.dataset.h : '', e.clientX, e.clientY);
    try { peEl.setPointerCapture(e.pointerId); } catch (er) {}
  });
  // つかんでいる間の2本目の指は、どこに触れても大きさ・向きに使う。それ以外で切り抜きの外に触れたら、選ぶのをやめる
  document.addEventListener('pointerdown', function (e) {
    if (!pe || peBar.contains(e.target)) return;
    if (pd) {
      if (e.pointerId === pd.id) return;
      e.preventDefault(); e.stopPropagation();
      if (pd.id2 !== null || pd.h || e.pointerType !== 'touch') return;
      var a = pd.a1, r = pd.r, id = pd.id, t0 = pd.t0;
      grabAt(id, '', a[0], a[1]);
      pd.r = r; pd.t0 = t0; pd.moved = true; pd.id2 = e.pointerId; pd.c = pd.c1 = [e.clientX, e.clientY];
      return;
    }
    if (!peEl.contains(e.target)) donePiece();
  }, true);
  function pdMove(e) {
    if (!pd || !pe) return;
    if (e.pointerId === pd.id) pd.a1 = [e.clientX, e.clientY];
    else if (e.pointerId === pd.id2) pd.c1 = [e.clientX, e.clientY];
    else return;
    e.preventDefault();
    gesture();
  }
  function gesture() {
    var r = pd.r, b = pd.b, it = pe.it, rot = pd.rot, dx = pd.a1[0] - pd.a[0], dy = pd.a1[1] - pd.a[1];
    if (!pd.moved) { if (Math.hypot(dx, dy) < 5) return; pd.moved = true; }
    var W = b.w * r.width, H = b.h * r.height, cx = (b.x + b.w / 2) * r.width, cy = (b.y + b.h / 2) * r.height; // 紙の左上から（ピクセル）
    var make = function (k, x, y) { return { x: x / r.width - b.w * k / 2, y: y / r.height - b.h * k / 2, w: b.w * k, h: b.h * k }; };
    var kMax = Math.min(1 / b.w, 1 / b.h), kMin = Math.min(1, 0.08 / b.w);
    if (pd.id2 !== null) { // 2本指: 広げる・ひねる・動かす
      var v0 = [pd.c[0] - pd.a[0], pd.c[1] - pd.a[1]], v1 = [pd.c1[0] - pd.a1[0], pd.c1[1] - pd.a1[1]];
      var k = Math.max(kMin, Math.min(kMax, Math.hypot(v1[0], v1[1]) / Math.max(20, Math.hypot(v0[0], v0[1]))));
      pe.r = snapRot(rot + (Math.atan2(v1[1], v1[0]) - Math.atan2(v0[1], v0[0])) / RAD);
      var t = (pe.r - rot) * RAD, mx = (pd.a[0] + pd.c[0]) / 2 - r.left, my = (pd.a[1] + pd.c[1]) / 2 - r.top;
      var nx = (pd.a1[0] + pd.c1[0]) / 2 - r.left, ny = (pd.a1[1] + pd.c1[1]) / 2 - r.top, ox = (cx - mx) * k, oy = (cy - my) * k;
      pe.b = fitBox(make(k, nx + ox * Math.cos(t) - oy * Math.sin(t), ny + ox * Math.sin(t) + oy * Math.cos(t)), pe.r, it);
    } else if (pd.h === 'rot') {
      var g0 = Math.atan2(pd.a[1] - r.top - cy, pd.a[0] - r.left - cx), g1 = Math.atan2(pd.a1[1] - r.top - cy, pd.a1[0] - r.left - cx);
      pe.r = snapRot(rot + (g1 - g0) / RAD);
      pe.b = fitBox(b, pe.r, it);
    } else if (pd.h) { // 角: 反対の角を止めて、縦横の比を変えずに広げる・縮める
      var c = Math.cos(rot * RAD), s = Math.sin(rot * RAD), sx = pd.h.indexOf('l') >= 0 ? -1 : 1, sy = pd.h.indexOf('t') >= 0 ? -1 : 1;
      var lx = dx * c + dy * s, ly = -dx * s + dy * c; // 切り抜きの向きで見た動き
      var kk = Math.max((W + lx * sx) / W, (H + ly * sy) / H);
      if (kk < 1) kk = Math.max(0, 1 + (lx * sx * W + ly * sy * H) / (W * W + H * H));
      var at = function (q) { var u = sx * W * (q - 1) / 2, v = sy * H * (q - 1) / 2; return make(q, cx + u * c - v * s, cy + u * s + v * c); };
      kk = Math.max(kMin, Math.min(kMax, kk));
      if (kk > 1 && insideBox(b, rot, it) && !insideBox(at(kk), rot, it)) { // 紙の端まで
        var lo = 1, hi = kk; for (var i = 0; i < 14; i++) { var mid = (lo + hi) / 2; if (insideBox(at(mid), rot, it)) lo = mid; else hi = mid; }
        kk = lo;
      }
      pe.b = at(kk);
    } else {
      if (leaving(pd.a1[0], pd.a1[1], pd.a)) { startCarry(pd.a1[0], pd.a1[1], pd.a[0], pd.a[1], r, b, pd.id); return; }
      pe.b = fitBox(make(1, cx + dx, cy + dy), rot, it);
    }
    drawSoon();
  }
  function pdEnd(e) {
    if (!pd || !pe || (e.pointerId !== pd.id && e.pointerId !== pd.id2)) return;
    var g = pd, off = e.type === 'pointercancel';
    if (g.id2 !== null && !off) { // 2本のうち1本を離した: 残った指で、そのまま動かせる
      var rest = e.pointerId === g.id ? [g.id2, g.c1] : [g.id, g.a1];
      grabAt(rest[0], '', rest[1][0], rest[1][1]); pd.moved = true; pd.quiet = true;
      return;
    }
    pd = null;
    peEl.classList.remove('held'); peBar.hidden = false;
    if (off) { pe.b = clone(pe.sb); pe.r = pe.sr; drawPiece(); return; } // OSに取り消された: 元の場所へ
    keepPiece();
    if (g.moved || g.h || g.fresh || performance.now() - g.t0 > 300) return;
    // 選んである切り抜きを、もう一度たたいた: 選ぶのをやめる（すぐ2回なら拡大、全画面なら道具の帯も出す）
    var twice = performance.now() - pickedAt < 450;
    donePiece();
    if (twice) App.tapZoom(e.clientX, e.clientY);
    else if (document.body.classList.contains('focus') && App.hooks.singleTap) { leftAt = -1e9; App.hooks.singleTap(e.clientX, e.clientY); }
  }
  window.addEventListener('pointermove', pdMove, true);
  window.addEventListener('pointerup', pdEnd, true);
  window.addEventListener('pointercancel', pdEnd, true);
  $('pieceDone').addEventListener('click', function () { donePiece(); });
  $('pieceReset').addEventListener('click', function () { // 切り抜いたときの大きさ・向きに戻す（まん中はそのまま）
    if (!pe) return;
    var c = pe.p.cut, b = pe.b;
    pe.r = 0;
    pe.b = fitBox({ x: b.x + b.w / 2 - c.w / 2, y: b.y + b.h / 2 - c.h / 2, w: c.w, h: c.h }, 0, pe.it);
    keepPiece();
  });
  $('pieceTurn').addEventListener('click', function () { // 右に90°（紙に入らないときだけ、入るまで縮める）
    if (!pe) return;
    var b = pe.b, rot = norm(pe.r + 90), e = half(b, rot, pe.it), k = Math.min(1, 0.5 / e[0], 0.5 / e[1]);
    pe.r = rot;
    pe.b = fitBox({ x: b.x + b.w * (1 - k) / 2, y: b.y + b.h * (1 - k) / 2, w: b.w * k, h: b.h * k }, rot, pe.it);
    keepPiece();
  });
  function pieceAt(x, y, any) { // any: 動かせない絵（ページ全体を写したもの）も
    if (!S.hasFile || S.kind !== 'scrap') return null;
    var at = App.pageAt(x, y); if (!at) return null;
    var q = topPiece(at.n, (x - at.rect.left) / at.rect.width, (y - at.rect.top) / at.rect.height), it = any && !q && itemAt(at.n);
    if (it && !it.gone && !it.box) q = it;
    return q ? { n: at.n, q: q } : null;
  }
  /* 「タッチ」の道具（スクラップブックのアプリだけ）: 切り抜きに触れると選べて、そのまま動かせる。
     ほかの道具のときは、切り抜きに触れても何も起きない（書くこと・めくることに集中できるように） */
  function touchGrab(e) {
    if (S.tool !== 'touch' || pe || ca) return null;
    var o = pieceAt(e.clientX, e.clientY); if (!o) return null;
    var id = e.pointerId, x = e.clientX, y = e.clientY, t0 = performance.now(), last = null, two = null, end = false;
    pickedAt = t0;
    editPiece(o.n, o.q, true).then(function () {
      if (!pe || pe.p !== o.q || end || pd) return;
      grabAt(id, '', x, y, t0); pd.fresh = true;
      if (two) { pd.moved = true; pd.id2 = two.id; pd.c = two.a; pd.c1 = two.b; }
      if (last) { pd.a1 = last; gesture(); }
    });
    return { // つかんだあとは、上の pdMove・pdEnd が受け取る
      move: function (pt, ev) { last = [ev.clientX, ev.clientY]; },
      up: function () { end = true; },
      second: function (ev) { two = { id: ev.pointerId, a: [ev.clientX, ev.clientY], b: [ev.clientX, ev.clientY] }; return true; },
      move2: function (ev) { two.b = [ev.clientX, ev.clientY]; }, up2: function () { two = null; }
    };
  }
  App.hooks.grab = touchGrab;
  var penG = null;
  App.tools.touch = { // ペンでも同じ
    down: function (pt, e) { penG = touchGrab(e); },
    move: function (pt, e) { if (penG) penG.move(pt, e); },
    up: function () { if (penG) penG.up(); penG = null; }
  };
  App.on('tool', function (t) {
    if (t !== 'touch') { donePiece(); return; }
    App.setStatus('タッチ: 切り抜きに触れると、動かせます。2本指で大きさと向き、長押しで元の資料');
  });
  function editFromMenu(n) { App.toolbar.setTool('touch'); return editPiece(n); }

  /* 長押し: どの道具のときでも、その切り抜きの元の資料を開くボタンを、指の近くに出す */
  var hpop = document.createElement('div'), hAnchor = document.createElement('i'), hFrom = null;
  hpop.className = 'pop menu'; hpop.id = 'holdMenu';
  hAnchor.style.cssText = 'position:fixed;width:1px;height:1px;pointer-events:none';
  document.body.appendChild(hpop); document.body.appendChild(hAnchor);
  function holdAsk(x, y) {
    var o = pieceAt(x, y, true), f = o && o.q.from; if (!f) return false;
    hFrom = f;
    hpop.innerHTML = '<button class="item">元の資料を開く…<small>「' + esc(f.name) + '」' + esc(f.page) + 'ページ</small></button>';
    hAnchor.style.left = x + 'px'; hAnchor.style.top = (y + 16) + 'px';
    App.toolbar.closePops();
    App.toolbar.showPop(hpop, hAnchor);
    var h = hpop.offsetHeight; // 指に隠れないように、入るなら上に出す
    if (!hpop.classList.contains('side') && y - 30 - h > 8) { hpop.classList.add('up'); hpop.style.top = (y - 30 - h) + 'px'; }
    return true;
  }
  hpop.addEventListener('click', function (e) {
    if (!e.target.closest('.item') || !hFrom) return;
    App.toolbar.closePops(); openFrom(hFrom);
  });
  App.hooks.hold = function (cx, cy) {
    if (pe || ca || App.busy() || !holdAsk(cx, cy)) return null;
    return { move: function () {}, up: function () {} }; // 指を離しても、ボタンは残す
  };
  document.addEventListener('visibilitychange', function () { if (document.hidden) donePiece(); });

  /* ---------- 切り抜きを、別のページへ ----------
     つかんだまま、見開きのもう片方か、画面の端まで持っていくと、紙から離れて指についてくる（ca）。
     端で少し待つとページがめくれ、離した所のページに貼る。移した切り抜きは、行き先の item.more に入る。
     もとの紙は残す（切り抜きがなくなったら it.gone）。空になったら、消すかどうかを聞く */
  var ca = null, EDGE = 44;
  // 開いている並び（curItems）と、端末の記録（items。送ったファイルの id も入っている）の両方を、同じやり方で直す
  async function patchItems(sid, fn) {
    await Store.patchBook(sid, function (r) {
      var items = clone(r.items || []); fn(items);
      return { items: items, dirty: true, editedAt: Date.now() };
    });
    touched(sid);
  }
  function setBox(items, id, box, rot) { Source.pics(items).forEach(function (q) { if (q.id === id) setPos(q, box, rot); }); }
  function byId(items, id) { return items.filter(function (x) { return x.id === id; })[0]; }
  // id の切り抜きをページから外す。外した記録を返す（もとからの絵なら、紙だけ残す）
  function takeOut(it, id) {
    if (it.id === id) { it.gone = true; return it; }
    var q = (it.more || []).filter(function (x) { return x.id === id; })[0];
    if (q) { it.more = it.more.filter(function (x) { return x !== q; }); if (!it.more.length) delete it.more; }
    return q;
  }
  function edgeDir(x, y) {
    var r = App.stage.getBoundingClientRect();
    if (S.vert) return y < r.top + EDGE ? -1 : y > r.bottom - EDGE ? 1 : 0;
    return x < r.left + EDGE ? -1 : x > r.right - EDGE ? 1 : 0;
  }
  function leaving(x, y, from) { // from: つかんだ場所。もともと端の近くをつかんだときは、端へ向けて動かすまで離れない
    if (S.total < 2) return false;
    var at = App.pageAt(x, y), d = edgeDir(x, y);
    if (d && edgeDir(from[0], from[1]) === d && (S.vert ? y - from[1] : x - from[0]) * d < 20) d = 0;
    return !!d || !!(at && at.n !== pe.n);
  }
  // x0, y0: つかんだ場所。r, b: そのときの紙と切り抜きの場所。pid: 編集の画面から引っぱったときの指
  function startCarry(x, y, x0, y0, r, b, pid) {
    var d = Math.min(window.devicePixelRatio || 1, 2);
    drawPiece(); // 書き込みを、今の場所に合わせておく
    var p = pe, W = Math.round(r.width * d), H = Math.round(r.height * d);
    var on = function (sel) { return function (s, i) { return sel[i]; }; }, off = function (sel) { return function (s, i) { return !sel[i]; }; };
    // 指についてくる絵: 切り抜き＋その上の書き込み・付箋（ふちからはみ出した線も入るように、まわりも含めて写す）
    var full = document.createElement('canvas'), fx = full.getContext('2d'), bb = pe.b;
    full.width = W; full.height = H;
    Source.drawPieces(fx, [{ box: bb, rot: p.r }], [p.ims[p.ps.indexOf(p.p)]], W, H);
    App.drawList(fx, S.strokes[p.n].filter(on(p.selS)), W, H);
    var nt = (S.notes[p.n] || []).filter(on(p.selN));
    if (nt.length && App.hooks.drawNotes) App.hooks.drawNotes(fx, nt, W, H);
    fx.save(); fx.translate((bb.x + bb.w / 2) * W, (bb.y + bb.h / 2) * H); fx.rotate(p.r * RAD);
    fx.strokeStyle = getComputedStyle(peBox).borderTopColor; fx.lineWidth = 2 * d; fx.strokeRect(-bb.w * W / 2, -bb.h * H / 2, bb.w * W, bb.h * H); fx.restore();
    var ex = half(bb, p.r, p.it), mx = bb.x + bb.w / 2, my = bb.y + bb.h / 2, u = [mx - ex[0], my - ex[1], mx + ex[0], my + ex[1]];
    S.strokes[p.n].filter(on(p.selS)).forEach(function (s) {
      var w = (+s.width || 4) * (s.tool === 'highlighter' ? 5 : 1) / 2000;
      s.points.forEach(function (q) { u = [Math.min(u[0], q[0] - w), Math.min(u[1], q[1] - w), Math.max(u[2], q[0] + w), Math.max(u[3], q[1] + w)]; });
    });
    nt.forEach(function (t) { var nb = Notes.box(t), a = p.it.w / p.it.h; u = [Math.min(u[0], t.x - nb.w / 2), Math.min(u[1], t.y - nb.h * a / 2), Math.max(u[2], t.x + nb.w / 2), Math.max(u[3], t.y + nb.h * a / 2)]; });
    u = [Math.max(0, u[0] - 0.004), Math.max(0, u[1] - 0.004), Math.min(1, u[2] + 0.004), Math.min(1, u[3] + 0.004)];
    var g = document.createElement('canvas'), gw = Math.max(1, Math.round((u[2] - u[0]) * W)), gh = Math.max(1, Math.round((u[3] - u[1]) * H));
    g.id = 'pieceGhost'; g.width = gw; g.height = gh;
    g.getContext('2d').drawImage(full, -u[0] * W, -u[1] * H);
    full.width = full.height = 0;
    g.style.width = (u[2] - u[0]) * r.width + 'px'; g.style.height = (u[3] - u[1]) * r.height + 'px';
    document.body.appendChild(g);
    ca = { sid: S.key, n: p.n, it: p.it, p: p.p, b: clone(bb), b0: p.sb, r0: p.sr, rot: p.r, st0: p.ss, nt0: p.sn, inS: p.ss.filter(on(p.selS)), inN: p.sn.filter(on(p.selN)),
      g: g, ox: (u[0] - bb.x) * r.width, oy: (u[1] - bb.y) * r.height, w: bb.w * r.width, h: bb.h * r.height, dx: x0 - r.left - b.x * r.width, dy: y0 - r.top - b.y * r.height, // 指から、切り抜きの左上（回す前の四角）まで
     
      was: { gone: p.it.gone, more: p.it.more }, timer: 0, dir: 0, pid: pid };
    // もとの紙から外して見せる（保存は、置いたときに）
    var show = leavePiece();
    peEl.classList.remove('held');
    S.strokes[ca.n] = p.ss.filter(off(p.selS));
    S.notes[ca.n] = p.sn.filter(off(p.selN)); if (!S.notes[ca.n].length) delete S.notes[ca.n];
    takeOut(ca.it, ca.p.id);
    Promise.resolve(App.repaint(ca.n)).then(show, show);
    if (pid !== null) {
      window.addEventListener('pointermove', caMove, true);
      window.addEventListener('pointerup', caUp, true);
      window.addEventListener('pointercancel', caUp, true);
    }
    moveCarry(x, y);
  }
  function caMove(e) { if (ca && e.pointerId === ca.pid) { e.preventDefault(); moveCarry(e.clientX, e.clientY); } }
  function caUp(e) { if (ca && e.pointerId === ca.pid) endCarry(e.type === 'pointercancel'); }
  function moveCarry(x, y) {
    if (!ca || ca.end) return;
    ca.x = x; ca.y = y;
    ca.g.style.transform = 'translate3d(' + (x - ca.dx + ca.ox) + 'px,' + (y - ca.dy + ca.oy) + 'px,0)';
    var dir = edgeDir(x, y);
    if (dir === ca.dir) return;
    ca.dir = dir; clearTimeout(ca.timer);
    if (dir) ca.timer = setTimeout(carryTurn, 600);
  }
  // 端で待っている間、ページをめくる（待ち続けると、続けてめくれる）
  function carryTurn() {
    if (!ca || ca.end || !ca.dir) return;
    var ps = shownPages(), to = ca.dir > 0 ? ps[ps.length - 1] + 1 : ps[0] - 1;
    if (to < 1 || to > S.total) { App.setStatus(ca.dir > 0 ? 'これが最後のページです' : 'これが最初のページです'); return; }
    ca.timer = setTimeout(carryTurn, 1100);
    App.goPage(to);
  }
  function stopCarry() {
    window.removeEventListener('pointermove', caMove, true);
    window.removeEventListener('pointerup', caUp, true);
    window.removeEventListener('pointercancel', caUp, true);
    clearTimeout(ca.timer); ca.end = true;
  }
  function putBack(c) { // もとの紙に戻す
    if (c.was.gone) c.it.gone = true; else delete c.it.gone;
    if (c.was.more) c.it.more = c.was.more; else delete c.it.more;
  }
  async function endCarry(cancel) {
    var c = ca; if (!c || c.end) return;
    stopCarry();
    var n = 0, box = null, id = c.p.id, made = '', again = 0;
    try {
      if (!cancel) {
        // 紙を描き直している間は、隣のページが分からない（番号が -1）ので、少し待つ
        for (var w = 0; w < 20 && !App.pageAt(c.x, c.y) && (App.stillPage() < 0 || (S.vert && w < 6)); w++) await new Promise(function (r) { setTimeout(r, 50); });
        if (S.key !== c.sid || !S.hasFile) return;
        // 指の下のページ（なければ、切り抜きのまん中の下。それもなければ今のページ）
        var gx = c.x - c.dx, gy = c.y - c.dy;
        var at = App.pageAt(c.x, c.y) || App.pageAt(gx + c.w / 2, gy + c.h / 2) || { n: S.page, rect: App.wrap.getBoundingClientRect() };
        n = at.n;
        var to = itemAt(n), kw = c.it.w / to.w, kh = c.it.h / to.h, b = c.b;
        // 紙の大きさが違っても、切り抜きの大きさは変えない（紙より大きいときだけ、入るまで縮める）
        var bw = b.w * kw, bh = b.h * kh, f = Math.min(1, 1 / bw, 1 / bh); bw *= f; bh *= f;
        box = rbox(fitBox({ x: (gx - at.rect.left) / at.rect.width, y: (gy - at.rect.top) / at.rect.height, w: bw, h: bh }, c.rot, to));
      }
      if (cancel || n === c.n) { // 同じページに置いた・取り消された
        putBack(c);
        S.strokes[c.n] = c.st0; S.notes[c.n] = c.nt0;
        if (!cancel) {
          var f1 = mover({ box: c.b0, rot: c.r0 }, c.it, { box: box, rot: c.rot }, c.it), k1 = box.w / c.b0.w;
          S.strokes[c.n] = c.st0.map(function (s) { return c.inS.indexOf(s) >= 0 ? moveStroke(s, f1, k1) : s; });
          S.notes[c.n] = c.nt0.map(function (t) { return c.inN.indexOf(t) >= 0 ? moveNote(t, f1, k1) : t; });
          pushMove(c.n, c.p, c.b0, c.r0, c.st0, c.nt0, S.notes[c.n]);
          setPos(c.p, box, c.rot);
        }
        if (!S.notes[c.n].length) delete S.notes[c.n];
        App.commit(c.n);
        if (!cancel) await patchItems(c.sid, function (items) { setBox(items, id, box, c.rot); });
        await App.repaint(c.n);
        if (!cancel) again = c.n;
        return;
      }
      var main = c.p === c.it, nid = id;
      if (main) { // ページの絵は、そのページのもの。切り抜きとして移すときは、写しを作る
        var pr = await Store.getPage(id);
        if (!pr || !pr.data) throw new Error('page_missing');
        nid = made = Source.rid('p');
        await Store.putPage({ id: nid, scrap: c.sid, data: pr.data, w: pr.w, h: pr.h, at: Date.now() });
        if (S.key !== c.sid || !S.hasFile) throw new Error('closed');
      }
      var cs = Math.min(1, 1 / (c.p.cut.w * kw), 1 / (c.p.cut.h * kh));
      var cut = Object.assign({}, c.p.cut, { w: r4(c.p.cut.w * kw * cs), h: r4(c.p.cut.h * kh * cs) }), toId = to.id, fromId = c.it.id;
      var make = function (q) { // q: もとの記録
        var y = { id: nid, w: q.w, h: q.h, cut: cut, box: box, from: q.from, at: q.at };
        if (c.rot) y.rot = c.rot;
        if (q.bw) y.bw = true;
        if (!main && q.file) y.file = q.file;
        return clone(y);
      };
      var mv = function (items) {
        var A = byId(items, fromId), B = byId(items, toId); if (!A || !B) return;
        var q = takeOut(A, id); if (q) B.more = (B.more || []).concat([make(q)]);
      };
      await patchItems(c.sid, mv);
      if (S.key !== c.sid || !S.hasFile) return;
      to.more = (to.more || []).concat([make(c.p)]);
      var f = mover({ box: c.b0, rot: c.r0 }, c.it, { box: box, rot: c.rot }, to), k = box.w / c.b0.w;
      S.strokes[n] = (S.strokes[n] || []).concat(c.inS.map(function (s) { return moveStroke(s, f, k); }));
      var nt = (S.notes[n] || []).concat(c.inN.map(function (t) { return moveNote(t, f, k); }));
      if (nt.length) S.notes[n] = nt;
      S.undo = []; S.redo = [];
      App.commit(c.n); App.commit(n); App.flushSave();
      await App.repaint(n);
      // 右下の出典などを、置いたページのものに（見開きのもう片方は、描き終わってから入れかえられる）
      for (var t = 0; S.spread && S.page !== n && t < 8 && !App.focusPage(n); t++) await new Promise(function (r) { setTimeout(r, 60); });
      App.setStatus('切り抜きを' + n + 'ページ目に移しました');
      if (!Source.pieces(c.it).length && !(S.strokes[c.n] || []).length && !(S.notes[c.n] || []).length) askEmpty(c.it, c.n);
      showSource(); markPiece(); markBw();
    } catch (e) {
      console.error(e);
      if (made) Store.delPage(made).catch(function () {});
      if (S.key === c.sid && S.hasFile) { // もとに戻す
        putBack(c); S.strokes[c.n] = c.st0; if (c.nt0.length) S.notes[c.n] = c.nt0;
        App.commit(c.n); App.repaint(c.n);
      }
      App.setStatus('切り抜きを移せませんでした（端末の空きが足りない可能性があります）');
    } finally { c.g.remove(); if (ca === c) ca = null; if (again && S.key === c.sid) editPiece(again, c.p); }
  }
  // 空になったページを、消すか残すか
  var eb = document.createElement('div'), ebIt = null, ebT = 0;
  eb.id = 'emptyBar'; eb.hidden = true;
  eb.innerHTML = '<span></span><button data-eb="keep">残す</button><button data-eb="del" class="go">ページを消す</button>';
  document.body.appendChild(eb);
  function hideEmpty() { eb.hidden = true; ebIt = null; clearTimeout(ebT); }
  function askEmpty(it, n) {
    ebIt = it; eb.firstChild.textContent = n + 'ページ目が空になりました';
    eb.hidden = false; clearTimeout(ebT); ebT = setTimeout(hideEmpty, 20000);
  }
  eb.addEventListener('click', function (e) {
    var b = e.target.closest('[data-eb]'); if (!b) return;
    var it = ebIt; hideEmpty();
    if (b.dataset.eb !== 'del' || !it) return;
    for (var n = 1; n <= S.total; n++) if (itemAt(n) === it) {
      if (!Source.pieces(it).length && !(S.strokes[n] || []).length && !(S.notes[n] || []).length) App.deletePage(n, true);
      return;
    }
  });
  App.on('layout', hideEmpty); App.on('close', hideEmpty);

  // 何枚か並べたページの切り抜きを1つ、すぐ後ろの新しいページへ分ける（並びが変わるので、開き直す）
  var peNew = document.createElement('button');
  peNew.id = 'pieceNew'; peNew.textContent = '新しいページへ'; peNew.hidden = true;
  peBar.insertBefore(peNew, $('pieceDone'));
  var splitting = false;
  peNew.addEventListener('click', async function () {
    if (!pe || splitting) return;
    splitting = true;
    try {
      var n = pe.n, it = pe.it, p = pe.p, sid = S.key, selS = pe.selS, selN = pe.selN, main = p === it, nid = p.id;
      await donePiece();
      if (main) {
        var pr = await Store.getPage(p.id);
        if (!pr || !pr.data) throw new Error('page_missing');
        nid = Source.rid('p');
        await Store.putPage({ id: nid, scrap: sid, data: pr.data, w: pr.w, h: pr.h, at: Date.now() });
      }
      if (S.key !== sid || !S.hasFile) return;
      var st = S.strokes[n] || [], nt = S.notes[n] || [];
      App.flushSave();
      var ann = clone(App.exportData()), pages = {}, notes = {};
      var lay = ann.layout && ann.layout.length ? ann.layout : S.layout.map(function (e) { return { src: e.src }; });
      for (var i = 1; i <= S.total; i++) {
        var j = i > n ? i + 1 : i;
        if ((S.strokes[i] || []).length) pages[j] = clone(S.strokes[i]);
        if ((S.notes[i] || []).length) notes[j] = clone(S.notes[i]);
      }
      var split = function (o, l, sel) {
        var a = l.filter(function (x, k) { return !sel[k]; }), b = l.filter(function (x, k) { return sel[k]; });
        if (a.length) o[n] = clone(a); else delete o[n];
        if (b.length) o[n + 1] = clone(b);
      };
      split(pages, st, selS); split(notes, nt, selN);
      App.closeDoc();
      await patchItems(sid, function (items) {
        var A = byId(items, it.id), q = clone(takeOut(A, p.id));
        var x = { id: nid, w: A.w, h: A.h, from: q.from, at: q.at, cut: q.cut, box: q.box };
        if (q.rot) x.rot = q.rot;
        if (q.bw) x.bw = true;
        if (!main && q.file) x.file = q.file;
        items.push(x);
        lay.splice(n, 0, { src: items.length });
      });
      ann.layout = lay; ann.pages = pages; ann.notes = notes;
      await Store.putAnn(sid, ann);
      await open(sid, n + 1);
      App.setStatus('切り抜きを、新しい' + (n + 1) + 'ページ目に分けました');
    } catch (e) { console.error(e); App.setStatus('切り抜きを分けられませんでした'); }
    finally { splitting = false; }
  });

  App.on('page', function () { if (pe && S.page !== pe.n) donePiece(); });
  App.on('close', function () { if (pe) leavePiece()(); if (ca && !ca.end) { stopCarry(); ca.g.remove(); ca = null; } });
  App.on('resize', function () { if (pe) drawPiece(); });
  // 見えているページのうち、切り抜きのページ（今のページを先に）
  function shownPiece() {
    var a = [S.page], m = S.spread ? App.stillPage() : 0; if (m) a.push(m);
    for (var i = 0; i < a.length; i++) if (isPiece(a[i])) return a[i];
    return 0;
  }
  function markPiece() {
    var n = shownPiece();
    $('pieceBtn').hidden = !n; $('trayPiece').hidden = !n;
  }
  $('pieceBtn').addEventListener('click', function () { var n = shownPiece(); App.toolbar.closePops(); if (n) editFromMenu(n); });
  $('moreBtn').addEventListener('click', markPiece);
  App.on('page', markPiece); App.on('open', markPiece); App.on('layout', markPiece);

  /* ---------- PDFにして共有 ---------- */
  var libP = null;
  function loadLib() {
    if (window.PDFLib) return Promise.resolve();
    if (!libP) libP = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = LIB; s.onload = resolve;
      s.onerror = function () { libP = null; reject(new Error('lib_load')); };
      document.head.appendChild(s);
    });
    return libP;
  }
  function rgb(c) {
    var n = parseInt(String(c || '').replace('#', '').slice(0, 6), 16);
    if (!isFinite(n)) n = 0x1b2430;
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  }
  // 線を描く命令（画面と同じ太さ・色・透明度。手書きノートの pdf-write.js と同じ描き方）
  function strokeOps(L, page, list, w, h, oy) {
    var ops = [], gs = null;
    (list || []).forEach(function (s) {
      if (!s || !Array.isArray(s.points) || !s.points.length) return;
      var p = s.points, col = rgb(s.color), base = (+s.width || 4) * w / 1000;
      var pts = p.map(function (pt) { return [pt[0] * w, oy + h - pt[1] * h]; });
      var pr = function (j) { return isFinite(p[j][2]) ? p[j][2] : 0.5; };
      ops.push(L.pushGraphicsState(), L.setStrokingRgbColor(col[0], col[1], col[2]),
        L.setLineCap(L.LineCapStyle.Round), L.setLineJoin(L.LineJoinStyle.Round));
      if (s.tool === 'highlighter') {
        if (!gs) gs = page.maybeEmbedGraphicsState({ opacity: 0.35, borderOpacity: 0.35 });
        ops.push(L.setGraphicsState(gs), L.setLineWidth(base * 5), L.moveTo(pts[0][0], pts[0][1]));
        for (var i = 1; i < pts.length; i++) ops.push(L.lineTo(pts[i][0], pts[i][1]));
        if (pts.length === 1) ops.push(L.lineTo(pts[0][0] + 0.01, pts[0][1]));
        ops.push(L.stroke());
      } else if (pts.length === 1) {
        ops.push(L.setLineWidth(base * (0.85 + 0.3 * pr(0))), L.moveTo(pts[0][0], pts[0][1]), L.lineTo(pts[0][0] + 0.01, pts[0][1]), L.stroke());
      } else {
        var lastW = null;
        for (var j = 1; j < pts.length; j++) {
          var lw = Math.round(base * (0.85 + 0.3 * (pr(j) + pr(j - 1)) / 2) * 20) / 20;
          if (lw !== lastW) {
            if (lastW !== null) ops.push(L.stroke());
            ops.push(L.setLineWidth(lw), L.moveTo(pts[j - 1][0], pts[j - 1][1]));
            lastW = lw;
          }
          ops.push(L.lineTo(pts[j][0], pts[j][1]));
        }
        ops.push(L.stroke());
      }
      ops.push(L.popGraphicsState());
    });
    return ops;
  }
  // 文字は絵にして貼る（PDFに日本語の文字をそのまま入れるには、フォントを丸ごと埋め込む必要があるため）
  var FONT = '-apple-system, "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif';
  function pngBytes(canvas) { return Source.canvasBlob(canvas, 'image/png').then(function (b) { return b.arrayBuffer(); }); }
  // 付箋を、画面と同じ見た目で絵にする（ページの横幅を P ピクセルとして描く）
  function noteCanvas(t) {
    var P = 1600, b = Notes.box(t), c = document.createElement('canvas');
    c.width = Math.ceil(b.w * P); c.height = Math.ceil(b.h * P);
    Notes.paint(c.getContext('2d'), t, c.width / 2, c.height / 2, P, true);
    return c;
  }
  function captionCanvas(text) {
    var c = document.createElement('canvas'), x = c.getContext('2d'), fs = 26;
    x.font = fs + 'px ' + FONT;
    c.width = Math.min(2400, Math.ceil(x.measureText(text).width) + 8); c.height = 40;
    x = c.getContext('2d');
    x.font = fs + 'px ' + FONT; x.fillStyle = '#6b655c'; x.textBaseline = 'middle';
    x.fillText(text, 4, 21, c.width - 8);
    return c;
  }
  var STRIP = 16; // ページの下に足す、出典を書く帯の高さ（PDFの単位）
  async function buildPdf(id) {
    await loadLib();
    var rec = await Store.getBook(id);
    var ann = isOpen(id) ? (App.flushSave(), App.exportData()) : await Store.getAnn(id);
    var v = view(rec, ann), L = PDFLib, pdf = await L.PDFDocument.create();
    pdf.setTitle(rec.name);
    for (var i = 0; i < v.items.length; i++) {
      var it = v.items[i], ps = Source.pieces(it);
      var w = it.w, h = it.h, page = pdf.addPage([w, h + STRIP]);
      for (var q = 0; q < ps.length; q++) {
        var pr = await Store.getPage(ps[q].id);
        if (!pr || !pr.data) continue;
        var jpg = pr.data;
        if (ps[q].bw) { // 白黒にしたページは、白黒の絵にしてから入れる
          var bc = await Source.pageImage(ps[q].id, true);
          jpg = await (await Source.canvasBlob(bc, 'image/jpeg', 0.85)).arrayBuffer();
        }
        var bx = ps[q].box || { x: 0, y: 0, w: 1, h: 1 }; // 切り抜きは、白い紙の box の所に（rot: まん中を軸に右回り。PDFの角度は左回りで、左下が軸）
        var em = await pdf.embedJpg(jpg), ra = -(ps[q].rot || 0) * RAD, hw = bx.w * w / 2, hh = bx.h * h / 2;
        page.pushOperators(L.pushGraphicsState(), L.rectangle(0, STRIP, w, h), L.clip(), L.endPath());
        page.drawImage(em, { x: (bx.x + bx.w / 2) * w - hw * Math.cos(ra) + hh * Math.sin(ra), y: STRIP + h - (bx.y + bx.h / 2) * h - hw * Math.sin(ra) - hh * Math.cos(ra),
          width: hw * 2, height: hh * 2, rotate: L.degrees(ra / RAD) });
        page.pushOperators(L.popGraphicsState());
      }
      var ops = strokeOps(L, page, (v.ann.pages || {})[i + 1], w, h, STRIP);
      // 線は、ページの絵の中だけに見せる（切り抜いたページでは、四角からはみ出した所がある）
      if (ops.length) page.pushOperators.apply(page, [L.pushGraphicsState(), L.rectangle(0, STRIP, w, h), L.clip(), L.endPath()].concat(ops, [L.popGraphicsState()]));
      var notes = (v.ann.notes || {})[i + 1] || [];
      for (var k = 0; k < notes.length; k++) {
        var t = notes[k], nc = noteCanvas(t), img = await pdf.embedPng(await pngBytes(nc));
        var nw = w * Notes.box(t).w, nh = nw * nc.height / nc.width;
        var nx = Math.max(0, Math.min(w - nw, t.x * w - nw / 2)), ny = Math.max(STRIP, Math.min(STRIP + h - nh, STRIP + h - t.y * h - nh / 2));
        page.drawImage(img, { x: nx, y: ny, width: nw, height: nh, opacity: 0.96 });
        nc.width = nc.height = 0;
      }
      var src = [];
      ps.forEach(function (x) { var t = x.from && '「' + x.from.name + '」 ' + x.from.page + 'ページ' + (x.cut ? '（一部）' : ''); if (t && src.indexOf(t) < 0) src.push(t); });
      if (src.length) {
        var cc = captionCanvas(src.join('、')), ci = await pdf.embedPng(await pngBytes(cc));
        var ch = STRIP * 0.72, cw = Math.min(w - 12, ch * cc.width / cc.height);
        page.drawImage(ci, { x: 6, y: (STRIP - ch) / 2, width: cw, height: ch });
        cc.width = cc.height = 0;
      }
    }
    var bytes = await pdf.save();
    return new File([bytes], (rec.name || 'スクラップブック') + '.pdf', { type: 'application/pdf' });
  }
  function download(f) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }
  async function send(f) {
    if (navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: f.name }); return true; }
      catch (e) {
        if (e.name === 'AbortError') return true;      // 共有メニューを閉じた
        if (e.name === 'NotAllowedError') return false; // 準備に時間がかかった → もう一度タップしてもらう
        throw e;
      }
    }
    download(f);
    return true;
  }
  var ready = null, busy = false;
  async function share(id) {
    if (busy) return;
    busy = true;
    App.setStatus('PDFを作っています…');
    try {
      var f = await buildPdf(id);
      if (!(await send(f))) { ready = f; $('shareName').textContent = f.name; $('shareDlg').classList.add('open'); }
    } catch (e) {
      console.error(e);
      App.setStatus(e.message === 'lib_load' ? '通信できないため、PDFを作れませんでした' : 'PDFを作れませんでした');
    } finally { busy = false; }
  }
  $('shareGo').addEventListener('click', function () {
    var f = ready; ready = null; $('shareDlg').classList.remove('open');
    if (f) send(f).catch(function (e) { console.error(e); App.setStatus('共有できませんでした'); });
  });
  $('shareClose').addEventListener('click', function () { ready = null; $('shareDlg').classList.remove('open'); });
  $('shareBtn').addEventListener('click', function () { App.toolbar.closePops(); if (S.hasFile && S.kind === 'scrap') share(S.key); });

  window.Scrap = {
    create: create, rename: rename, remove: remove, open: open, add: add, pick: pick, share: share, buildPdf: buildPdf,
    sourceOf: sourceOf, sourcesOf: sourcesOf, sourceText: sourceText, openSource: openSource, moving: function () { return !!(ca || pe); }, view: view, normalize: normalize, list: list,
    isBw: isBw, setBw: setBw, bwPick: bwPick, cancelCut: endCut,
    isPiece: isPiece, editPiece: editFromMenu, justLeft: function () { return performance.now() - leftAt < 900; }, editShown: function () { var n = shownPiece(); if (n) editFromMenu(n); }, donePiece: donePiece
  };
})();
