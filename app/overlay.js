/*
 * overlay.js — 配信用の表示本体
 * チャットに対象スタンプが来たら「名前＋スタンプ」を画面下に出す。
 * 新しい人が来ると、今いる人は少し小さくなって左へずれる。最大 cfg.max 人。
 */
(function () {
  'use strict';

  var TC = window.TwitchChat;
  var OC = window.OverlayConfig;

  var STAGE_W = 1920;
  var SHOW_INTERVAL = 450;   // 一斉に来たときの表示間隔(ms)
  var QUEUE_LIMIT = 10;      // 待ち行列の上限
  var LOAD_TIMEOUT = 1500;   // 画像の読み込みを待つ上限(ms)

  var cfg = OC.parseConfig(location.search);
  var stage = document.getElementById('stage');
  var debugEl = document.getElementById('debug');
  var inFrame = window.parent && window.parent !== window;

  var targets = { names: new Set(), ids: new Set(), all: false };
  var ignoreSet = new Set();
  var cards = [];   // 表示中の枠（新しい順）
  var queue = [];
  var lastShow = 0;
  var cooldown = new TC.Cooldown();   // 同じ人の間隔
  var pumping = false;
  var client = null;

  /* ---------- 設定の反映 ---------- */

  var stageW = STAGE_W, stageH = 1080;   // 舞台の大きさ（px）
  var sizeNow = cfg.size;                // 実際に描くスタンプの大きさ（px）

  function isStrip() { return cfg.area !== 'screen'; }
  function bottomPx() { return isStrip() ? Math.round(sizeNow * OC.STRIP.bottom) : cfg.y; }

  // 舞台の大きさを決める
  //  ・スタンプの部分だけ：ブラウザソースの大きさそのまま（拡大縮小せず、その場の解像度で描く）。
  //    ソースが低くても、はみ出さないようにスタンプの大きさを下げて収める
  //  ・画面全体：1920x1080 の舞台を表示領域に収める（縦横比が違うときは中央に置く）
  function fit() {
    if (isStrip()) {
      stageW = window.innerWidth;
      stageH = window.innerHeight;
      stage.style.width = stageW + 'px';
      stage.style.height = stageH + 'px';
      stage.style.transform = 'none';
      sizeNow = Math.max(24, Math.min(cfg.size, Math.floor(stageH / OC.STRIP.height)));
    } else {
      stageW = STAGE_W;
      stageH = 1080;
      stage.style.width = STAGE_W + 'px';
      stage.style.height = '1080px';
      var k = Math.min(window.innerWidth / STAGE_W, window.innerHeight / 1080);
      var dx = (window.innerWidth - STAGE_W * k) / 2;
      var dy = (window.innerHeight - 1080 * k) / 2;
      stage.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + k + ')';
      sizeNow = cfg.size;
    }
    stage.style.setProperty('--size', sizeNow + 'px');
    stage.style.setProperty('--y', bottomPx() + 'px');
  }

  function refit() {
    fit();
    cards.forEach(measure);
    layout();
  }

  function applyConfig(next) {
    var prevChannel = cfg.channel;
    var prevSize = cfg.size;
    cfg = next;
    targets = {
      names: new Set(cfg.emotes.map(function (e) { return e.name; }).filter(Boolean)),
      ids: new Set(cfg.emotes.map(function (e) { return e.id; }).filter(Boolean)),
      all: cfg.all
    };
    ignoreSet = new Set(cfg.ignore);
    fit();
    stage.classList.toggle('no-sway', !cfg.sway);
    NameStyle.apply(stage, cfg);   // 名前のフォント・クレヨンのかすれ・背景
    cards.forEach(function (c) { setAccent(c); });
    while (cards.length > cfg.max) removeCard(cards[cards.length - 1], 'pushed');
    cards.forEach(measure);        // 大きさやフォントが変わると名前の幅も変わる
    layout();
    debugEl.hidden = !cfg.debug;
    if (client && prevChannel !== cfg.channel) client.setChannel(cfg.channel);
  }

  /* ---------- スタンプ画像 ---------- */

  var imageCache = new Map();   // id → Promise<{ src, isStatic }>

  function preload(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var t = setTimeout(function () { resolve(); }, LOAD_TIMEOUT); // 遅いときは待たずに出す
      img.onload = function () { clearTimeout(t); resolve(); };
      img.onerror = function () { clearTimeout(t); reject(); };
      img.src = src;
    });
  }

  // アニメ版を先に試し、無ければ静止版（静止版はゆらゆら揺らす）
  function loadEmote(emote) {
    if (emote.src) return Promise.resolve({ src: emote.src, isStatic: !!emote.isStatic });
    if (!imageCache.has(emote.id)) {
      var animated = TC.emoteUrl(emote.id, 'animated');
      var still = TC.emoteUrl(emote.id, 'static');
      imageCache.set(emote.id, preload(animated)
        .then(function () { return { src: animated, isStatic: false }; })
        .catch(function () {
          return preload(still).then(function () { return { src: still, isStatic: true }; },
            function () { return { src: still, isStatic: true }; });
        }));
    }
    return imageCache.get(emote.id);
  }

  /* ---------- 枠 ---------- */

  function el(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  // チャットの名前の色：文字だけのときは文字の色、白い名札のときは縁の色に使う
  function setAccent(c) {
    if (cfg.color && c.color) c.el.style.setProperty('--accent', c.color);
    else c.el.style.removeProperty('--accent');
    c.nameEl.style.setProperty('--nm-ink', NameStyle.inkColor(c.color, cfg.color));
  }

  function setContent(c, ev, img) {
    c.color = ev.color;
    c.msgId = ev.msgId;
    c.displayName = ev.displayName;
    NameStyle.setText(c.nameEl, ev.displayName);
    c.imgEl.src = img.src;
    c.wrapEl.classList.toggle('is-static', img.isStatic);
    setAccent(c);
  }

  /* ---------- 登場エフェクト（キラキラ・花・音符） ---------- */

  var FX_COLORS = ['#ff8fc8', '#ffd36b', '#7fdcff', '#b9a2ff', '#ffffff', '#8ff0c0', '#ffb08a', '#ff6f9c'];
  var FX_CENTER = ['#ffe27a', '#fff6c8', '#ffffff', '#ffd0e4'];

  function rand(a, b) { return a + Math.random() * (b - a); }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function pickWeighted(w) {
    var keys = Object.keys(w);
    var total = keys.reduce(function (s, k) { return s + w[k]; }, 0);
    var r = Math.random() * total;
    for (var i = 0; i < keys.length; i++) { r -= w[keys[i]]; if (r <= 0) return keys[i]; }
    return keys[keys.length - 1];
  }

  function fxSvg(kind, color, center) {
    switch (kind) {
      case 'sparkle':   // 四つ星のキラキラ
        return '<svg viewBox="0 0 24 24"><path d="M12 0C12.9 7.6 16.4 11.1 24 12 16.4 12.9 12.9 16.4 12 24 11.1 16.4 7.6 12.9 0 12 7.6 11.1 11.1 7.6 12 0Z" fill="' + color + '"/>' +
          '<circle cx="12" cy="12" r="2.4" fill="#fff" fill-opacity=".9"/></svg>';
      case 'twinkle':   // 小さな十字のきらめき
        return '<svg viewBox="0 0 24 24"><path d="M12 3C12.5 9.5 14.5 11.5 21 12 14.5 12.5 12.5 14.5 12 21 11.5 14.5 9.5 12.5 3 12 9.5 11.5 11.5 9.5 12 3Z" fill="' + color + '"/></svg>';
      case 'flower':    // 五弁の花
        return '<svg viewBox="0 0 24 24"><g fill="' + color + '">' +
          [0, 72, 144, 216, 288].map(function (a) {
            return '<ellipse cx="12" cy="6.3" rx="4.1" ry="5.4" transform="rotate(' + a + ' 12 12)"/>';
          }).join('') +
          '</g><circle cx="12" cy="12" r="3.1" fill="' + center + '"/></svg>';
      case 'note':      // ♪
        return '<svg viewBox="0 0 24 24"><g fill="' + color + '">' +
          '<ellipse cx="8.6" cy="18" rx="4.6" ry="3.4" transform="rotate(-22 8.6 18)"/>' +
          '<rect x="11.6" y="3" width="2.1" height="15.4" rx="1"/>' +
          '<path d="M13.6 3C14 6.5 19.6 7.6 19.1 12.6 18.4 10 16.3 8.7 13.6 8.5Z"/></g></svg>';
      default:          // ♫
        return '<svg viewBox="0 0 24 24"><g fill="' + color + '">' +
          '<ellipse cx="6" cy="19" rx="3.8" ry="2.9" transform="rotate(-22 6 19)"/>' +
          '<ellipse cx="17" cy="17" rx="3.8" ry="2.9" transform="rotate(-22 17 17)"/>' +
          '<rect x="8.5" y="5.5" width="1.9" height="13.6"/>' +
          '<rect x="19.5" y="3.5" width="1.9" height="13.6"/>' +
          '<path d="M8.5 5.5 21.4 3.5V7L8.5 9Z"/></g></svg>';
    }
  }

  // 1回分のエフェクト。数・種類の比率・色・広がり・上への流れ・出るタイミングを毎回ランダムに。
  function burst(c, small) {
    var size = sizeNow;
    // 舞台の外へ飛び出さないよう、飛べる範囲（スタンプの中心から、スタンプの座標で）を求める
    var cs = c.s || 1;
    var cx = c.cx || stageW / 2;
    var fromBottom = bottomPx() + (c.el.offsetHeight - size / 2) * cs;
    var room = {
      left: cx / cs, right: (stageW - cx) / cs,
      up: (stageH - fromBottom) / cs, down: fromBottom / cs
    };
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    var weights = {
      sparkle: rand(0.3, 1.2),
      twinkle: rand(0, 0.6),
      flower: rand(0, 1),
      note: rand(0, 1),
      notes: rand(0, 0.6)
    };
    var count = small ? Math.round(rand(3, 6)) : Math.round(rand(5, 11));
    var palette = shuffle(FX_COLORS).slice(0, Math.round(rand(2, 4)));
    var spread = rand(0.75, 1.2);                 // 広がりの大きさ
    var lift = rand(0.05, 0.5);                   // 上へ流れる強さ
    var stagger = Math.random() < 0.5 ? rand(20, 90) : 0;   // 順々に出るか、いっせいに出るか
    var baseAngle = rand(0, 360);

    for (var i = 0; i < count; i++) {
      var kind = pickWeighted(weights);
      var isNote = kind === 'note' || kind === 'notes';
      var s = size * (kind === 'twinkle' ? rand(0.09, 0.15) : kind === 'sparkle' ? rand(0.14, 0.27) : isNote ? rand(0.17, 0.28) : rand(0.15, 0.24));
      var fx = el('span', 'fx');
      fx.style.width = fx.style.height = s.toFixed(1) + 'px';
      fx.style.marginLeft = fx.style.marginTop = (-s / 2).toFixed(1) + 'px';
      fx.style.zIndex = Math.random() < 0.75 ? '2' : '0';   // ときどきスタンプの後ろを通る
      fx.innerHTML = fxSvg(kind, pick(palette), pick(FX_CENTER));
      c.wrapEl.appendChild(fx);

      // 角度はだいたい均等に散らしつつゆらぎを入れる
      var ang = (baseAngle + i * 360 / count + rand(-28, 28)) * Math.PI / 180;
      var r0 = size * rand(0.08, 0.3);
      var r1 = size * rand(0.5, 0.95) * spread;
      var x0 = Math.cos(ang) * r0, y0 = Math.sin(ang) * r0 * 0.8;
      var x1 = Math.cos(ang) * r1;
      var y1 = Math.sin(ang) * r1 * 0.8 - size * lift * rand(0.5, 1.5) - (isNote ? size * rand(0.1, 0.35) : 0);
      var wob = rand(-1, 1) * size * (isNote ? 0.16 : 0.08);   // 音符はふわふわ横に揺れる
      var m = s * 0.6 + Math.abs(wob);
      x1 = clamp(x1, -room.left + m, room.right - m);
      y1 = clamp(y1, -room.up + s * 0.6, room.down - s * 0.6);
      x0 = clamp(x0, -room.left + m, room.right - m);
      var rot0 = isNote ? rand(-25, 25) : rand(-60, 60);
      var rot1 = rot0 + (kind === 'sparkle' || kind === 'twinkle' ? rand(-160, 160) : isNote ? rand(-30, 30) : rand(-90, 90));
      var peak = kind === 'flower' ? rand(1.05, 1.2) : 1;
      var endScale = rand(0.45, 0.9);
      var twinkle = kind === 'sparkle' || kind === 'twinkle';

      var frames = [];
      [0, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 1].forEach(function (t) {
        var e = 1 - Math.pow(1 - t, 2.4);
        var x = x0 + (x1 - x0) * e + wob * Math.sin(Math.PI * t * (isNote ? 2 : 1));
        var y = y0 + (y1 - y0) * e;
        var sc = t < 0.12 ? 0.2 + (peak - 0.2) * (t / 0.12) : peak + (endScale - peak) * ((t - 0.12) / 0.88);
        var op = t === 0 ? 0 : t >= 1 ? 0 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
        if (twinkle && (t === 0.4 || t === 0.7)) { op *= 0.45; sc *= 0.7; }   // ちかちか瞬く
        frames.push({
          offset: t,
          opacity: op,
          transform: 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) rotate(' + (rot0 + (rot1 - rot0) * e).toFixed(1) + 'deg) scale(' + sc.toFixed(3) + ')'
        });
      });
      var anim = fx.animate(frames, {
        duration: rand(900, 1700),
        delay: stagger * i + rand(0, 220),
        easing: 'linear',
        fill: 'both'
      });
      anim.onfinish = (function (node) { return function () { node.remove(); }; })(fx);
    }
  }

  function measure(c) {
    c.width = c.el.offsetWidth || sizeNow;
  }

  function createCard(ev, img) {
    var c = { key: ev.key, timer: null };
    c.el = el('div', 'card instant');
    var pop = el('div', 'pop');
    c.wrapEl = el('div', 'emote-wrap');
    c.imgEl = el('img', 'emote');
    c.imgEl.alt = '';
    c.imgEl.decoding = 'async';
    c.nameEl = NameStyle.make('name');
    c.wrapEl.appendChild(c.imgEl);
    pop.appendChild(c.wrapEl);
    pop.appendChild(c.nameEl);
    c.el.appendChild(pop);
    setContent(c, ev, img);
    stage.appendChild(c.el);
    measure(c);
    return c;
  }

  // 位置と大きさを計算して並べる。新しい人ほど右、古い人ほど左・小さく。
  // 並び全体の真ん中を、いつも基準の位置にそろえる（1人目は真ん中に出て、人が増えるたびに全体が左へずれる）。
  //  ・スタンプの部分だけ：帯の真ん中。入りきらないときは全体を少し縮めて収める
  //  ・画面全体：横位置（x %）
  function layout() {
    if (!cards.length) return;
    function gapOf(s) { return sizeNow * OC.STRIP.gap * s; }
    var total = 0;
    cards.forEach(function (c, i) {
      var s = Math.pow(cfg.shrink, i);
      total += c.width * s + (i ? gapOf(s) : 0);
    });
    var factor = 1;
    var center;
    if (isStrip()) {
      var avail = stageW - sizeNow * OC.STRIP.pad * 2;
      if (total > avail) factor = Math.max(0.5, avail / total);
      center = stageW / 2;
    } else {
      center = STAGE_W * cfg.x / 100;
    }
    // 並びの右端（いちばん新しい人の右側）から、左へ順に置いていく
    var right = center + total * factor / 2;
    cards.forEach(function (c, i) {
      var s0 = Math.pow(cfg.shrink, i);
      var s = s0 * factor;
      if (i) right -= gapOf(s0) * factor;
      var w = c.width * s;
      var cx = right - w / 2;
      c.el.style.transform = 'translateX(' + (cx - c.width / 2).toFixed(1) + 'px) scale(' + s.toFixed(4) + ')';
      c.el.style.zIndex = String(100 - i);
      c.s = s;
      c.cx = cx;
      right -= w;
    });
  }

  function restartAnim(c, cls) {
    c.el.classList.remove(cls);
    void c.el.offsetWidth;
    c.el.classList.add(cls);
    clearTimeout(c.animTimer);
    c.animTimer = setTimeout(function () { c.el.classList.remove(cls); }, 900);
  }

  function resetTimer(c) {
    clearTimeout(c.timer);
    c.timer = setTimeout(function () { removeCard(c, 'leaving'); }, cfg.sec * 1000);
  }

  function removeCard(c, mode) {
    var i = cards.indexOf(c);
    if (i >= 0) cards.splice(i, 1);
    clearTimeout(c.timer);
    if (c.removing) return;
    c.removing = true;
    c.el.classList.remove('bump');
    c.el.classList.add(mode);
    setTimeout(function () { c.el.remove(); }, 650);
    layout();
  }

  function show(ev, img) {
    cooldown.mark(ev.key, Date.now());   // 間隔は、実際に出た時から数える
    var existing = null;
    for (var i = 0; i < cards.length; i++) if (cards[i].key === ev.key) existing = cards[i];

    if (existing) {
      // 同じ人：1枠のまま最新の位置に戻し、表示時間もリセット
      cards.splice(cards.indexOf(existing), 1);
      cards.unshift(existing);
      setContent(existing, ev, img);
      measure(existing);
      restartAnim(existing, 'bump');
      resetTimer(existing);
      layout();
      burst(existing, true);
      return;
    }

    var c = createCard(ev, img);
    cards.unshift(c);
    while (cards.length > cfg.max) removeCard(cards[cards.length - 1], 'pushed');
    layout();
    // 新しい枠は最初の位置に瞬間移動させてから（スタイルを確定させてから）移動アニメを有効にする
    void c.el.offsetWidth;
    c.el.classList.remove('instant');
    burst(c, false);
    resetTimer(c);
  }

  /* ---------- 待ち行列（一斉に来ても順番に） ---------- */

  function enqueue(ev) {
    cooldown.mark(ev.key, Date.now());   // 順番待ちのあいだに送られた分も止める
    ev.ready = loadEmote(ev.emote);
    for (var i = queue.length - 1; i >= 0; i--) if (queue[i].key === ev.key) queue.splice(i, 1);
    queue.push(ev);
    while (queue.length > QUEUE_LIMIT) cooldown.forget(queue.shift().key);   // 出せなかった人は待たせない
    pump();
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function pump() {
    if (pumping) return;
    pumping = true;
    (function next() {
      if (!queue.length) { pumping = false; return; }
      var wait = lastShow + SHOW_INTERVAL - performance.now();
      sleep(Math.max(0, wait)).then(function () {
        var ev = queue.shift();
        if (!ev) { pumping = false; return; }
        return ev.ready.then(function (img) {
          show(ev, img);
          lastShow = performance.now();
        });
      }).then(next, next);
    })();
  }

  /* ---------- チャット ---------- */

  function onMessage(m) {
    if (!m.emotes.length) return;
    var ignored = ignoreSet.has(m.login);
    var em = ignored ? null : TC.pickEmote(m.emotes, targets);
    var key = m.login || m.displayName;
    var waiting = !!em && cooldown.remaining(key, cfg.cool, Date.now()) > 0;
    // 設定画面のプレビューでは「誰が・どのスタンプを送り・表示したか」を知らせる
    if (inFrame) {
      post({
        type: 'teo:chat',
        name: m.displayName,
        login: m.login,
        color: m.color,
        emotes: m.emotes.map(function (e) { return { id: e.id, name: e.name }; }),
        picked: em ? { id: em.id, name: em.name } : null,
        result: ignored ? 'ignored' : waiting ? 'cooldown' : em ? 'shown' : 'other'
      });
    }
    if (!em || waiting) return;
    enqueue({
      key: key,
      msgId: m.id,
      displayName: m.displayName,
      color: m.color,
      emote: { id: em.id, name: em.name }
    });
  }

  function removeByLogin(login) {
    queue = queue.filter(function (q) { return q.key !== login; });
    cards.slice().forEach(function (c) { if (c.key === login) removeCard(c, 'leaving'); });
  }

  function onClearChat(e) {
    if (e.login) removeByLogin(e.login);
    else { queue = []; cards.slice().forEach(function (c) { removeCard(c, 'leaving'); }); }
  }

  function onClearMsg(e) {
    queue = queue.filter(function (q) { return q.msgId !== e.msgId; });
    cards.slice().forEach(function (c) { if (e.msgId && c.msgId === e.msgId) removeCard(c, 'leaving'); });
  }

  var STATUS_TEXT = {
    idle: 'チャンネル未設定',
    connecting: '接続中…',
    connected: '接続済み',
    'not-found': 'チャンネルが見つかりません',
    reconnecting: '再接続待ち…'
  };

  function onStatus(state, detail) {
    debugEl.textContent = (STATUS_TEXT[state] || state) + (state === 'connected' ? '：#' + detail : '');
    post({ type: 'teo:status', state: state, detail: detail });
  }

  function post(msg) {
    if (inFrame) { try { window.parent.postMessage(msg, '*'); } catch (e) { /* noop */ } }
  }

  /* ---------- テスト用の人 ---------- */

  var DEMO_PEOPLE = [
    { name: 'ぴあのすき', color: '#FF69B4' },
    { name: 'ねこまる', color: '#1E90FF' },
    { name: 'Lumi_77', color: '#9ACD32' },
    { name: 'しろくま', color: '#8A2BE2' },
    { name: 'あおいろ', color: '#00B3B3' },
    { name: 'midnight_owl', color: '#FF7F50' },
    { name: 'もちこ', color: '#DAA520' },
    { name: 'はるかぜのおと', color: '' }
  ];
  var demoIndex = 0;

  // ペンライト2本をふりふりする仮の絵（スタンプの画像が分からないとき用）
  var PENLIGHT_SVG = 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-14 -16 140 132">' +
    '<defs>' +
    '<radialGradient id="ga"><stop offset="0" stop-color="#ffe0f1"/><stop offset=".45" stop-color="#ff6fb5" stop-opacity=".6"/><stop offset="1" stop-color="#ff6fb5" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="gb"><stop offset="0" stop-color="#e0fbff"/><stop offset=".45" stop-color="#3fd0ff" stop-opacity=".6"/><stop offset="1" stop-color="#3fd0ff" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="ta" x1="0" x2="1"><stop offset="0" stop-color="#ff7cc0"/><stop offset=".5" stop-color="#fff3fa"/><stop offset="1" stop-color="#ff5aa8"/></linearGradient>' +
    '<linearGradient id="tb" x1="0" x2="1"><stop offset="0" stop-color="#4fd6ff"/><stop offset=".5" stop-color="#f0fdff"/><stop offset="1" stop-color="#22b8f0"/></linearGradient>' +
    '</defs>' +
    '<g><animateTransform attributeName="transform" type="rotate" values="-24 38 104;12 38 104;-24 38 104" dur="0.8s" repeatCount="indefinite" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/>' +
    '<ellipse cx="38" cy="40" rx="19" ry="38" fill="url(#ga)"/>' +
    '<rect x="32" y="12" width="12" height="60" rx="6" fill="url(#ta)"/>' +
    '<rect x="31" y="70" width="14" height="30" rx="4" fill="#3a3450"/>' +
    '<rect x="33.5" y="75" width="9" height="3" rx="1.5" fill="#857ea3"/></g>' +
    '<g><animateTransform attributeName="transform" type="rotate" values="24 74 104;-12 74 104;24 74 104" dur="0.8s" repeatCount="indefinite" calcMode="spline" keySplines=".45 0 .55 1;.45 0 .55 1"/>' +
    '<ellipse cx="74" cy="40" rx="19" ry="38" fill="url(#gb)"/>' +
    '<rect x="68" y="12" width="12" height="60" rx="6" fill="url(#tb)"/>' +
    '<rect x="67" y="70" width="14" height="30" rx="4" fill="#3a3450"/>' +
    '<rect x="69.5" y="75" width="9" height="3" rx="1.5" fill="#857ea3"/></g>' +
    '</svg>');

  function demoEmote() {
    var withId = cfg.emotes.filter(function (e) { return e.id; });
    if (withId.length) {
      var e = withId[Math.floor(Math.random() * withId.length)];
      return { id: e.id, name: e.name };
    }
    return { id: 'demo', name: 'demo', src: PENLIGHT_SVG };
  }

  function testPerson(person) {
    var p = person || DEMO_PEOPLE[demoIndex++ % DEMO_PEOPLE.length];
    enqueue({
      key: 'demo:' + p.name,
      msgId: '',
      displayName: p.name,
      color: p.color,
      emote: demoEmote()
    });
  }

  // checkCooldown: 本物のチャットと同じく、間隔のあいだは出さない（設定画面のテストボタン用）
  function testSameAgain(checkCooldown) {
    if (!cards.length) { testPerson(); return; }
    // 一番古い人がもう一度送ったことにする（最新の位置へ戻る動きが分かりやすい）
    var c = cards[cards.length - 1];
    var left = checkCooldown ? cooldown.remaining(c.key, cfg.cool, Date.now()) : 0;
    if (left > 0) {
      post({ type: 'teo:waiting', name: c.displayName, sec: Math.ceil(left / 1000) });
      return;
    }
    var p = DEMO_PEOPLE.filter(function (d) { return 'demo:' + d.name === c.key; })[0];
    if (p) testPerson(p);
    else enqueue({ key: c.key, msgId: '', displayName: c.displayName, color: c.color, emote: demoEmote() });
  }

  function startDemo() {
    var step = 0;
    (function tick() {
      step++;
      if (step % 6 === 0) testSameAgain(); else testPerson();
      setTimeout(tick, 1800);
    })();
  }

  /* ---------- 設定画面からの操作（プレビュー時） ---------- */

  window.addEventListener('message', function (ev) {
    var d = ev.data || {};
    switch (d.type) {
      case 'teo:config':
        applyConfig(OC.parseConfig(d.query));
        break;
      case 'teo:test':
        for (var i = 0; i < (d.count || 1); i++) testPerson();
        break;
      case 'teo:same':
        testSameAgain(true);
        break;
      case 'teo:clear':
        queue = [];
        cooldown.clear();
        cards.slice().forEach(function (c) { removeCard(c, 'leaving'); });
        break;
      default:
        break;
    }
  });

  /* ---------- 設定ファイル（overlay-settings.js）を読み直す ---------- */
  // このフォルダの overlay-settings.js を数秒ごとに読み直し、設定画面で変えた内容をその場で反映する
  // （URL の貼り替えが要らない）。設定ファイルがあれば、URL に設定が入っていてもファイルを優先する。
  // ファイルを使わないのは、設定画面のプレビューと、URL に file=0 を付けたときだけ。

  var SETTINGS_POLL = 2000;
  var urlParams = new URLSearchParams(location.search);
  var useSettingsFile = !cfg.preview && urlParams.get('file') !== '0';
  var fileQuery = null;

  // URL に付けた確認用の印（demo・debug・all）は、設定ファイルより優先する
  function withUrlFlags(q) {
    var p = new URLSearchParams(q);
    ['demo', 'debug', 'all'].forEach(function (k) { if (urlParams.has(k)) p.set(k, urlParams.get(k)); });
    return '?' + p.toString();
  }

  window.__overlaySettings = function (q) {
    if (!useSettingsFile || typeof q !== 'string' || q === fileQuery) return;
    fileQuery = q;
    applyConfig(OC.parseConfig(withUrlFlags(q)));
  };

  function pollSettings() {
    var s = document.createElement('script');
    s.src = (window.__dataBase || '') + 'overlay-settings.js?t=' + Date.now();
    s.onload = function () { s.remove(); };
    s.onerror = function () {
      s.remove();
      if (fileQuery === null && cfg.debug) debugEl.textContent = '設定ファイル（overlay-settings.js）がありません';
    };
    document.head.appendChild(s);
  }

  /* ---------- 開始 ---------- */

  NameStyle.install(document);   // 名前のフォントとクレヨンのフィルター
  fit();
  window.addEventListener('resize', refit);

  client = new TC.Client({
    channel: cfg.channel,
    onMessage: onMessage,
    onClearChat: onClearChat,
    onClearMsg: onClearMsg,
    onStatus: onStatus
  });
  applyConfig(cfg);
  client.connect();

  // 名札のフォント（日本語は文字ごとに分割配信）が届いたら、幅を測り直して並べ直す
  if (document.fonts) {
    var remeasure = function () { cards.forEach(measure); layout(); };
    if (document.fonts.ready) document.fonts.ready.then(remeasure);
    if (document.fonts.addEventListener) document.fonts.addEventListener('loadingdone', remeasure);
  }

  if (useSettingsFile) {
    pollSettings();
    setInterval(pollSettings, SETTINGS_POLL);
  }

  if (cfg.demo) startDemo();
  post({ type: 'teo:ready' });
})();
