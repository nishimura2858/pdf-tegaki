/* 手書きデータの、この端末での保存場所（IndexedDB「pdf-tegaki-strokes」。v103から）
   - v102 までは localStorage に入れていた。全部のノートを合わせて約5MBまでなので、
     いっぱいになると「この端末への保存に失敗しました」となって、書いた分が残らなかった
   - キーは前と同じ（strokes:pdf:<識別子>・strokes:view:…・strokes:backup:…・strokes:__blank__）。値はJSONの文字列
   - localStorage に strokes: のデータが残っていたら、それがいちばん新しい。次の2つの場合にできる
       1. 前の版のデータ（初めて v103 を開いたとき）
       2. アプリを離れるときの控え（IndexedDB に書き終わる前に、iPadに止められることがあるため）
     どちらも IndexedDB に写し、読み直して同じだと確かめてから localStorage を消す
   - v102 以前には戻さないこと（前の版は localStorage しか見ないので、手書きが空に見える） */
(function () {
  'use strict';
  var NAME = 'pdf-tegaki-strokes', STORE = 'strokes', PRE = 'strokes:', dbP = null;
  var mem = {}; // まだ IndexedDB に書き終わっていない分 { キー: { text } }

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function open() {
    if (!dbP) dbP = new Promise(function (resolve, reject) {
      var r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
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
  function once(mode, fn) {
    return open().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(STORE, mode), req = fn(t.objectStore(STORE)), out;
        if (req) req.onsuccess = function () { out = req.result; };
        t.oncomplete = function () { resolve(out); };
        t.onerror = t.onabort = function () { reject(t.error || new Error('idb')); };
      });
    });
  }
  // 1回失敗したら、つなぎ直してもう1回（iPadでは、裏に回っている間に接続が切れることがある）
  function tx(mode, fn) { return once(mode, fn).catch(function () { dbP = null; return once(mode, fn); }); }

  // 読む。なければ null。読めなかったときは失敗にする（「手書きなし」と取りちがえて、上書きしないように）
  function get(key) {
    if (mem[key]) return Promise.resolve(mem[key].text);
    var old = ls(key);
    if (old !== null) return Promise.resolve(old);
    return tx('readonly', function (st) { return st.get(key); }).then(function (v) {
      return mem[key] ? mem[key].text : typeof v === 'string' ? v : null;
    });
  }
  // 書く。IndexedDB に書けなければ localStorage へ。どちらもだめなら失敗（書いた分は mem に残し、次の保存で書き直す）
  function set(key, text) {
    var rec = mem[key] = { text: text };
    return tx('readwrite', function (st) { if (mem[key] === rec) st.put(text, key); }).then(function () {
      if (mem[key] !== rec) return; // もっと新しい分を書いている
      delete mem[key];
      try { localStorage.removeItem(key); } catch (e) {}
    }, function (err) {
      console.error(err);
      if (mem[key] !== rec) return;
      localStorage.setItem(key, text); // いっぱいなら、ここで失敗になる
      delete mem[key];
    });
  }
  // アプリを離れるとき: まだ書き終わっていない分の控えを localStorage に置く（すぐに終わるので、止められても残る）
  function journal() {
    Object.keys(mem).forEach(function (k) { try { localStorage.setItem(k, mem[k].text); } catch (e) {} });
  }
  function lsKeys() {
    var out = [];
    try { for (var i = 0; i < localStorage.length; i++) { var k = localStorage.key(i); if (k && k.indexOf(PRE) === 0) out.push(k); } } catch (e) {}
    return out;
  }
  function keys() {
    return tx('readonly', function (st) { return st.getAllKeys(); }).then(function (l) {
      var seen = {};
      return l.concat(lsKeys(), Object.keys(mem)).filter(function (k) { return seen[k] ? false : (seen[k] = true); });
    });
  }
  // localStorage に残っている分を写す。1つずつ、確かめてから消す
  async function migrate() {
    var list = lsKeys(), n = 0;
    for (var i = 0; i < list.length; i++) {
      var k = list[i], text = null;
      try {
        await tx('readwrite', function (st) {
          text = mem[k] ? null : ls(k); // 書いている最中なら、そちらが新しい
          if (text !== null) st.put(text, k);
        });
        if (text === null) continue;
        var back = await tx('readonly', function (st) { return st.get(k); });
        if (back === text && ls(k) === text) { localStorage.removeItem(k); n++; }
      } catch (e) { console.error(e); } // 写せなかった分は localStorage に残り、次に開いたときにやり直す
    }
    return n;
  }

  // 端末の空きが減っても、勝手に消されにくい扱いにしてもらう（できる端末だけ）
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}

  window.Strokes = { get: get, set: set, keys: keys, journal: journal, pending: function (k) { return mem[k] ? mem[k].text : null; }, ready: migrate() };
})();
