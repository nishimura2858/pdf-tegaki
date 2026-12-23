/* スクイーズで道具を切り替える（v94）
   Apple Pencil Pro のスクイーズは、Webのページには届かない。そこで
     スクイーズ → iPadのショートカット（「URLの内容を取得」で /sq/<合言葉> を叩く）
     → ログイン用のサーバー（worker/index.js の Squeeze）→ つなぎっぱなしの WebSocket → ここ
   と回して、道具を順に切り替える。ページを開き直さないので、筆圧も書きかけもそのまま。
   - 合言葉はこの端末で作り、この端末に保存する（ほかの人が切り替えられないように、長くて当てられないもの）
   - アプリが前に出ている間だけつなぐ（後ろに下がったら切る。戻ってきたらつなぎ直す）
   - 届いた信号はためない。アプリがつながっていない間のスクイーズは、なかったことになる
   - 2026-12-16 に試したとき、サーバーを通る部分は 0.05〜0.12 秒。残りはショートカットの起動の時間 */
(function () {
  'use strict';
  var App = window.App, S = App.S;
  var $ = function (id) { return document.getElementById(id); };
  var KEY = 'sq:cfg';
  var TOOLS = [
    ['lasso', '投げ縄'], ['pen', 'ボールペン'], ['pencil', 'えんぴつ'],
    ['highlighter', 'マーカー'], ['eraser', '消しゴム'], ['laser', 'レーザー']
  ];
  var NAME = {}; TOOLS.forEach(function (t) { NAME[t[0]] = t[1]; });

  // mode: 'next' = 次の道具へ進む（いままでどおり） / 'palette' = ペン先の近くに道具のパレットを出す（GoodNotes のように）
  var cfg = { on: false, key: '', tools: ['pen', 'highlighter', 'eraser'], mode: 'next' };
  try {
    var saved = JSON.parse(localStorage.getItem(KEY));
    if (saved) {
      cfg.on = !!saved.on;
      cfg.mode = saved.mode === 'palette' ? 'palette' : 'next';
      if (/^[A-Za-z0-9_-]{22,64}$/.test(saved.key || '')) cfg.key = saved.key;
      if (Array.isArray(saved.tools)) {
        var ok = TOOLS.map(function (t) { return t[0]; }).filter(function (t) { return saved.tools.indexOf(t) >= 0; });
        if (ok.length >= 2) cfg.tools = ok;
      }
    }
  } catch (e) {}
  if (!cfg.key) cfg.on = false;
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} }
  function makeKey() {
    var b = new Uint8Array(18); crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function base() { return (window.APP_CONFIG || {}).AUTH_SERVER || ''; }
  function shortcutUrl() { return base() + '/sq/' + cfg.key; }

  /* ---------- 道具を切り替える ---------- */
  var lastAt = 0;
  function fire() {
    lastAt = Date.now();
    if (!S.hasFile || document.body.classList.contains('home-on') || !App.toolbar) { paint(); return; }
    if (cfg.mode === 'palette') { SqPal.toggle(); paint(); return; }
    var list = cfg.tools, i = list.indexOf(S.tool);
    var next = list[i < 0 ? 0 : (i + 1) % list.length];
    App.toolbar.setTool(next);
    paint();
  }

  /* ---------- サーバーとのつながり ---------- */
  var ws = null, retry = 0, retryT = null, pingT = null, pongAt = 0, state = 'off';
  function want() { return cfg.on && !!cfg.key && document.visibilityState === 'visible'; }
  function setState(s) { state = s; paint(); }
  function connect() {
    clearTimeout(retryT);
    if (!want() || ws) return;
    var w;
    try { w = new WebSocket(shortcutUrl().replace(/^http/, 'ws') + '/ws'); } catch (e) { later(); return; }
    ws = w; setState('wait');
    w.onopen = function () {
      if (ws !== w) return;
      retry = 0; pongAt = Date.now(); setState('on');
      clearInterval(pingT);
      pingT = setInterval(function () {
        if (ws !== w) return;
        // 返事が途切れていたら（iPadが眠った後など）、つなぎ直す
        if (Date.now() - pongAt > 70000) { drop(); connect(); return; }
        try { w.send('ping'); } catch (e) {}
      }, 30000);
    };
    w.onmessage = function (e) {
      if (ws !== w) return;
      pongAt = Date.now();
      if (e.data === 'pong') return;
      var d; try { d = JSON.parse(e.data); } catch (err) { return; }
      if (d && d.t === 'sq' && (!window.Pane || Pane.active())) fire(); // 2画面のときは、最後にさわったほうだけ
    };
    w.onclose = function () {
      if (ws !== w) return;
      ws = null; clearInterval(pingT); setState('off');
      later();
    };
  }
  function later() {
    if (!want()) return;
    clearTimeout(retryT);
    retryT = setTimeout(connect, Math.min(30000, 1000 * Math.pow(2, retry++)));
  }
  function drop() {
    clearTimeout(retryT); clearInterval(pingT);
    if (ws) { var w = ws; ws = null; w.onclose = w.onmessage = w.onopen = null; try { w.close(); } catch (e) {} }
    setState('off');
  }
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') { retry = 0; drop(); connect(); } else drop();
  });
  window.addEventListener('online', function () { retry = 0; connect(); });
  window.addEventListener('pageshow', function () { connect(); });

  /* ---------- 設定の画面 ---------- */
  var box = $('sq');
  function icon(t) {
    var s = document.querySelector('.topbar [data-tool="' + t + '"] svg');
    return s ? s.outerHTML : '';
  }
  function paint() {
    if (!box.classList.contains('open')) return;
    $('sqOn').classList.toggle('on', cfg.on);
    $('sqOn').setAttribute('aria-checked', cfg.on ? 'true' : 'false');
    var txt;
    if (!cfg.on) txt = '使っていません';
    else if (state === 'on') txt = 'つながっています（スクイーズを受け取れます）';
    else if (state === 'wait') txt = 'つないでいます…';
    else txt = 'つながっていません（通信を確かめてください。自動でつなぎ直します）';
    if (cfg.on && lastAt) {
      var d = new Date(lastAt);
      txt += '。最後に届いたのは ' + d.toLocaleTimeString('ja-JP');
    }
    $('sqState').textContent = txt;
    Array.prototype.forEach.call(document.querySelectorAll('[data-sqmode]'), function (b) {
      var on = b.dataset.sqmode === cfg.mode;
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    box.classList.toggle('sq-palmode', cfg.mode === 'palette');
    $('sqTools').innerHTML = TOOLS.map(function (t) {
      var on = cfg.tools.indexOf(t[0]) >= 0;
      return '<button class="sq-tool' + (on ? ' on' : '') + '" data-sqtool="' + t[0] + '" aria-pressed="' + on + '">' +
        icon(t[0]) + '<span>' + t[1] + '</span></button>';
    }).join('');
    $('sqOrder').textContent = cfg.tools.map(function (t) { return NAME[t]; }).join(' → ') + ' → ' + NAME[cfg.tools[0]] + ' …';
    $('sqUrlBox').hidden = !cfg.key;
    $('sqUrl').textContent = cfg.key ? shortcutUrl() : '';
  }
  function open() { box.classList.add('open'); paint(); }
  function close() { box.classList.remove('open'); }

  box.addEventListener('click', function (e) {
    if (e.target === box) { close(); return; }
    var b = e.target.closest('button'); if (!b) return;
    if (b.dataset.sqmode) { cfg.mode = b.dataset.sqmode === 'palette' ? 'palette' : 'next'; save(); paint(); return; }
    if (b.dataset.sqtool) {
      var t = b.dataset.sqtool, i = cfg.tools.indexOf(t);
      if (i >= 0) {
        if (cfg.tools.length <= 2) { App.setStatus('2つ以上選んでください'); return; }
        cfg.tools.splice(i, 1);
      } else {
        cfg.tools = TOOLS.map(function (x) { return x[0]; }).filter(function (x) { return x === t || cfg.tools.indexOf(x) >= 0; });
      }
      save(); paint(); return;
    }
    switch (b.id) {
      case 'sqBack': case 'sqClose': close(); if (b.id === 'sqClose' && window.Settings) Settings.close(); break;
      case 'sqOn':
        cfg.on = !cfg.on;
        if (cfg.on && !cfg.key) cfg.key = makeKey();
        save();
        if (cfg.on) { retry = 0; connect(); } else drop();
        paint();
        break;
      case 'sqCopy':
        if (!cfg.key) break;
        var url = shortcutUrl();
        (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject())
          .then(function () { App.setStatus('URLをコピーしました。ショートカットの「URLの内容を取得」に貼ってください'); },
            function () { App.setStatus('コピーできませんでした。URLを長押ししてコピーしてください'); });
        break;
    }
  });

  /* ---------- スクイーズのパレット（GoodNotes のように、ペン先の近くに出る） ----------
     - 上の段: 道具（投げ縄・ボールペン・えんぴつ・マーカー・消しゴム・レーザー）
     - 下の段: いまの道具の4色と太さ（よく使う4つ）。消しゴムなら大きさ
     - 道具を押すと持ちかえ、下の段もその道具のものに変わる（パレットは出たまま）
     - 紙に書き始める・外をさわる・もう一度スクイーズすると消える
     - 出す場所: ペン先（いちばん最近ペンがあった所。浮かせているだけでも追いかける）のすぐ上。入りきらなければ下 */
  var SqPal = (function () {
    var el = $('sqPal'), tEl = el.querySelector('.sp-tools'), subEl = el.querySelector('.sp-sub');
    var PAL_TOOLS = ['lasso', 'pen', 'pencil', 'highlighter', 'eraser', 'laser'];
    var WIDTHS = [0.5, 1.5, 3, 5], ESIZES = [[8, 8], [14, 13], [26, 19]];
    var penAt = null;
    function track(e) {
      if (e.pointerType !== 'pen') return;
      if (e.target && e.target.nodeType === 1 && el.contains(e.target)) return; // パレットの上ではペン先を追わない
      penAt = { x: e.clientX, y: e.clientY };
    }
    window.addEventListener('pointermove', track, true);
    window.addEventListener('pointerdown', track, true);

    function render() {
      var inf = App.toolbar.info();
      tEl.innerHTML = PAL_TOOLS.map(function (t) {
        return '<button class="sp-tool' + (t === inf.tool ? ' on' : '') + '" data-sptool="' + t + '" aria-label="' + NAME[t] + '">' + icon(t) + '</button>';
      }).join('');
      var h = '';
      if (inf.pen) {
        h += inf.pen.slots.map(function (c, i) {
          return '<button class="sp-color' + (i === inf.pen.sel ? ' on' : '') + '" data-spslot="' + i + '" style="--c:' + c + '" aria-label="色' + (i + 1) + '"></button>';
        }).join('');
        h += '<span class="sp-sep"></span>';
        h += WIDTHS.map(function (w) {
          var on = Math.abs(w - inf.pen.w) < 0.01;
          return '<button class="sp-width' + (on ? ' on' : '') + '" data-spwidth="' + w + '" aria-label="太さ ' + w.toFixed(1) + '"><i style="--d:' + (3 + w * 2.4) + 'px;--c:' + inf.pen.slots[inf.pen.sel] + '"></i></button>';
        }).join('');
      } else if (inf.tool === 'eraser') {
        h += ESIZES.map(function (e) {
          return '<button class="sp-esize' + (e[0] === inf.eraser ? ' on' : '') + '" data-spesize="' + e[0] + '" aria-label="消しゴムの大きさ"><i style="--d:' + e[1] + 'px"></i></button>';
        }).join('');
      }
      subEl.innerHTML = h;
      subEl.hidden = !h;
    }
    function place() {
      var W = window.innerWidth, H = window.innerHeight, w = el.offsetWidth, h = el.offsetHeight, x, y;
      if (penAt) {
        x = penAt.x - w / 2;
        y = penAt.y - h - 28;                       // ペン先のすぐ上（手で隠れないように）
        if (y < 8) y = penAt.y + 36;                 // 上に入りきらなければ下
      } else {
        var r = $('stage').getBoundingClientRect();
        x = r.left + r.width / 2 - w / 2; y = r.top + 16;
      }
      el.style.left = Math.round(Math.max(8, Math.min(W - w - 8, x))) + 'px';
      el.style.top = Math.round(Math.max(8, Math.min(H - h - 8, y))) + 'px';
    }
    function isOpen() { return el.classList.contains('open'); }
    function show() {
      if (App.palette) App.palette.close();
      App.toolbar.closePops();
      render();
      el.classList.add('open');
      place();
    }
    function hide() { el.classList.remove('open'); }
    function toggle() { if (isOpen()) hide(); else show(); }

    el.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var d = b.dataset;
      if (d.sptool) {
        if (d.sptool === S.tool) { hide(); return; } // いまの道具をもう一度押したら閉じる
        App.toolbar.setTool(d.sptool); render(); place(); return;
      }
      if (d.spslot !== undefined) { App.toolbar.setSlot(+d.spslot); render(); return; }
      if (d.spwidth) { App.toolbar.pickWidth(+d.spwidth); render(); return; }
      if (d.spesize) { App.toolbar.setEraser(+d.spesize); render(); return; }
    });
    function outside(e) {
      if (!isOpen()) return;
      var t = e.target && e.target.nodeType === 1 ? e.target : e.target && e.target.parentElement;
      if (t && el.contains(t)) return;
      hide();
    }
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('touchstart', outside, { capture: true, passive: true });
    App.on('inkdown', hide);
    App.on('page', hide);
    App.on('open', hide);
    // ほかの所（上のバーなど）で道具が変わったら、出ていれば中身を合わせる
    App.on('tool', function () { if (isOpen()) setTimeout(render, 0); });
    el.addEventListener('touchmove', function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false });
    return { toggle: toggle, show: show, hide: hide, isOpen: isOpen };
  })();

  connect();
  window.Squeeze = { open: open, close: close, palette: SqPal };
})();
