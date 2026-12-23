/*
 * settings.js — 設定画面
 * 入力 → 右のプレビュー（実物の overlay.html）に即反映 → OBS 用 URL を作る。
 * チャットへの接続はプレビューの overlay が行い、状態や流れたスタンプを postMessage で教えてくれる。
 */
(function () {
  'use strict';

  var TC = window.TwitchChat;
  var OC = window.OverlayConfig;
  var STORE_KEY = 'twitch-emote-overlay:settings';

  function $(s) { return document.querySelector(s); }
  function $$(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); }

  var cfg = load();
  var previewMode = null; // null = おまかせ（スタンプ未選択なら全部、選んであれば選んだものだけ）
  var frame = $('#frame');
  var frameReady = false;

  /* ---------- 保存・URL ---------- */

  function clean(c) {
    c.all = false; c.demo = false; c.debug = false; c.preview = false;
    return c;
  }

  function load() {
    var q = '';
    if (typeof window.__savedOverlaySettings === 'string') {
      q = window.__savedOverlaySettings;            // OBS が読んでいる設定ファイル（overlay-settings.js）
    } else {
      try { q = localStorage.getItem(STORE_KEY) || ''; } catch (e) { /* noop */ }
    }
    return clean(OC.parseConfig(q));
  }

  function save() {
    try { localStorage.setItem(STORE_KEY, OC.buildQuery(cfg)); } catch (e) { /* noop */ }
  }

  function overlayBase() {
    // ライブプレビュー（tools/dev-server.mjs）で開いているときも、OBS には本番と同じ file:/// の URL を出す
    if (window.__devFileBase) return window.__devFileBase + 'overlay.html';
    // OBS に貼るのは、いつも入口の overlay.html（GitHub の最新版を読み込む）
    return (window.__dataBase || new URL('./', location.href).href) + 'overlay.html';
  }

  // プレビューが反応するスタンプ（OBS 用 URL には影響しない）
  function effectiveMode() {
    return previewMode || (cfg.emotes.length ? 'targets' : 'all');
  }

  function previewQuery() {
    return OC.buildQuery(Object.assign({}, cfg, { preview: true, all: effectiveMode() === 'all' }));
  }

  function pushConfig() {
    if (frameReady) frame.contentWindow.postMessage({ type: 'teo:config', query: previewQuery() }, '*');
  }

  var saveTimer = null;
  function changed() {
    pushConfig();
    renderUrl();
    renderMode();
    renderArea();
    renderCool();
    scheduleWrite();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 250);
  }

  /* ---------- 接続状態 ---------- */

  var connState = 'idle';
  var shownSinceConnect = 0;

  function setStatus(state, detail) {
    if (state === 'connected' && connState !== 'connected') shownSinceConnect = 0;
    connState = state;
    var el = $('#status');
    var text = {
      idle: 'チャンネル未設定',
      connecting: '接続しています…',
      connected: '#' + (detail || cfg.channel) + ' のチャットを受信中',
      'not-found': 'チャンネルが見つかりません',
      reconnecting: '再接続しています…'
    }[state] || state;
    el.dataset.state = state;
    el.querySelector('.text').textContent = text;
    renderLive();
  }

  // プレビュー左上の表示
  function renderLive() {
    var live = $('#live');
    var text = live.querySelector('.live-text');
    live.dataset.state = connState;
    var old = live.querySelector('.live-tag');
    if (old) old.remove();
    if (connState === 'connected') {
      var tag = document.createElement('span');
      tag.className = 'live-tag';
      tag.textContent = 'LIVE';
      live.insertBefore(tag, text);
      text.textContent = '#' + cfg.channel + (shownSinceConnect ? '' : '　スタンプが送られるのを待っています…');
    } else {
      text.textContent = {
        idle: 'チャンネルをつなぐと、送られたスタンプがここに出ます',
        connecting: '接続しています…',
        'not-found': 'チャンネルが見つかりません。名前を確かめてください',
        reconnecting: '再接続しています…'
      }[connState] || '';
    }
  }

  /* ---------- 1. チャンネル ---------- */

  var channelInput = $('#channel');
  var channelTimer = null;
  channelInput.addEventListener('input', function () {
    clearTimeout(channelTimer);
    channelTimer = setTimeout(function () {
      var ch = TC.normalizeChannel(channelInput.value);
      // URL を貼ったときは、すぐにチャンネル名だけの表示に整える
      if (ch && /twitch\.tv/i.test(channelInput.value)) channelInput.value = ch;
      if (ch === cfg.channel) return;
      cfg.channel = ch;
      setStatus(ch ? 'connecting' : 'idle');
      changed();
      analyze(ch);
      renderObsAccount();
    }, 600);
  });
  channelInput.addEventListener('blur', function () {
    // URL を貼った場合などは、正規化した名前に置き換えて見せる
    var ch = TC.normalizeChannel(channelInput.value);
    if (ch && ch !== channelInput.value) channelInput.value = ch;
  });

  /* ---------- 2. スタンプ ---------- */

  function hasTarget(em) {
    return cfg.emotes.some(function (t) { return (em.id && t.id === em.id) || t.name === em.name; });
  }

  function addTarget(name, id) {
    name = String(name || '').trim();
    if (!name) return;
    if (cfg.emotes.some(function (t) { return t.name === name; })) return;
    if (!id) id = findEmoteId(name);
    cfg.emotes.push({ name: name, id: id || '' });
    renderTargets();
    renderAnalysis();
    changed();
  }

  function removeTarget(name) {
    cfg.emotes = cfg.emotes.filter(function (t) { return t.name !== name; });
    renderTargets();
    renderAnalysis();
    changed();
  }

  function renderTargets() {
    var box = $('#targets');
    box.textContent = '';
    box.classList.toggle('compact', cfg.emotes.length > 8);
    if (!cfg.emotes.length) {
      var p = document.createElement('div');
      p.className = 'chips-empty';
      p.textContent = 'まだ選ばれていません。下の一覧から選ぶか、名前を入れてください。';
      box.appendChild(p);
      return;
    }
    cfg.emotes.forEach(function (t) {
      var chip = document.createElement('span');
      chip.className = 'chip';
      if (t.id) {
        var img = document.createElement('img');
        img.src = TC.emoteUrl(t.id, 'default', '2.0');
        img.alt = '';
        chip.appendChild(img);
      } else {
        var q = document.createElement('span');
        q.className = 'noimg';
        q.textContent = '?';
        q.title = 'チャットに一度流れると画像が出ます。反応はスタンプ名で行います';
        chip.appendChild(q);
      }
      chip.title = t.name;
      var label = document.createElement('span');
      label.className = 'chip-name';
      label.textContent = t.name;
      chip.appendChild(label);
      var x = document.createElement('button');
      x.type = 'button';
      x.textContent = '×';
      x.title = t.name + ' を外す';
      x.setAttribute('aria-label', t.name + ' を外す');
      x.addEventListener('click', function () { removeTarget(t.name); });
      chip.appendChild(x);
      box.appendChild(chip);
    });
  }

  $('#addForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('#emoteInput');
    input.value.split(/[\s,、]+/).forEach(function (n) { addTarget(n); });
    input.value = '';
    input.focus();
  });

  /* ---- チャンネルのスタンプ分析（過去のコメント＋オリジナル＋ライブ） ---- */

  var POPULAR_LIMIT = 36;
  var ana = {
    channel: '',
    token: 0,
    stats: new Map(),        // id → 集計（過去のコメント＋ライブ）
    history: null,           // { messages, from, to }
    historyState: 'idle',    // idle | loading | ok | not-joined | error
    live: 0,                 // 分析のあとに届いたライブのメッセージ数
    originals: [],           // オリジナルスタンプ
    originalIds: new Set(),
    originalsState: 'idle',  // idle | loading | ok | not-found | error
    tab: null                // null = おまかせ
  };

  function findEmoteId(name) {
    var id = '';
    ana.originals.forEach(function (e) { if (e.name === name) id = e.id; });
    if (!id) ana.stats.forEach(function (s) { if (s.name === name) id = s.id; });
    return id;
  }

  // 名前だけで登録していたスタンプの ID を覚える（画像表示と確実な判定のため）
  function learnIds(list) {
    var learned = false;
    list.forEach(function (em) {
      cfg.emotes.forEach(function (t) {
        if (!t.id && t.name === em.name) { t.id = em.id; learned = true; }
      });
    });
    if (learned) { renderTargets(); changed(); }
  }

  function analyze(channel) {
    var token = ++ana.token;
    ana.channel = channel;
    ana.stats = new Map();
    ana.history = null;
    ana.live = 0;
    ana.originals = [];
    ana.originalIds = new Set();
    if (!channel) {
      ana.historyState = ana.originalsState = 'idle';
      renderAnalysis();
      return;
    }
    ana.historyState = ana.originalsState = 'loading';
    renderAnalysis();

    ChannelInfo.loadChannelEmotes(channel).then(function (r) {
      if (token !== ana.token) return;
      ana.originals = r.emotes;
      ana.originalIds = new Set(r.emotes.map(function (e) { return e.id; }));
      ana.originalsState = r.notFound ? 'not-found' : 'ok';
      learnIds(r.emotes);
      maybeAutoPick();
      renderAnalysis();
    }, function () {
      if (token !== ana.token) return;
      ana.originalsState = 'error';
      renderAnalysis();
    });

    ChannelInfo.loadRecentMessages(channel).then(function (r) {
      if (token !== ana.token) return;
      var res = ChannelInfo.analyzeLines(r.lines, ana.stats);   // ライブで先に届いた分に足す
      ana.history = res;
      ana.historyState = r.errorCode === 'channel_not_joined' ? 'not-joined' : r.errorCode ? 'error' : 'ok';
      learnIds(Array.from(ana.stats.values()));
      renderAnalysis();
    }, function () {
      if (token !== ana.token) return;
      ana.historyState = 'error';
      renderAnalysis();
    });
  }

  // プレビューの接続から届いたライブのメッセージも集計に足す
  function onLiveChat(d) {
    if (!d.emotes || !d.emotes.length || !ana.channel) return;
    ChannelInfo.addMessage(ana.stats, { login: d.login, emotes: d.emotes }, Date.now());
    ana.live++;
    learnIds(d.emotes);
    renderAnalysis();
  }

  $('#reanalyze').addEventListener('click', function () { analyze(cfg.channel); });

  $$('#anaTabs button').forEach(function (b) {
    b.addEventListener('click', function () {
      ana.tab = b.dataset.tab;
      renderAnalysis();
    });
  });

  $('#animOnly').addEventListener('change', function () { renderAnalysis(); });

  function fmtSpan(ms) {
    var min = Math.max(1, Math.round(ms / 60000));
    if (min < 120) return min + ' 分';
    var h = Math.round(min / 60);
    return h < 48 ? h + ' 時間' : Math.round(h / 24) + ' 日';
  }

  // 一覧のボタン（使い回して画像のちらつきを防ぐ）
  function emoteTile(cache, em, meta, badges) {
    var b = cache[em.id];
    if (!b) {
      b = document.createElement('button');
      b.type = 'button';
      b.className = 'seen-item';
      b.dataset.id = em.id;
      var bd = document.createElement('span');
      bd.className = 't-badges';
      var img = document.createElement('img');
      img.src = TC.emoteUrl(em.id, 'default', '2.0');
      img.alt = em.name;
      img.loading = 'lazy';
      var name = document.createElement('span');
      name.className = 't-name';
      name.textContent = em.name;
      var m = document.createElement('span');
      m.className = 't-meta';
      b.appendChild(bd);
      b.appendChild(img);
      b.appendChild(name);
      b.appendChild(m);
      b.addEventListener('click', function () {
        if (hasTarget(em)) removeTarget(cfg.emotes.filter(function (t) { return t.id === em.id || t.name === em.name; })[0].name);
        else addTarget(em.name, em.id);
      });
    }
    delete cache[em.id];
    b.title = em.name + (meta ? '　' + meta : '');
    b.querySelector('.t-meta').textContent = meta || '';
    var bd2 = b.querySelector('.t-badges');
    var html = badges.map(function (x) { return '<i class="mini ' + x[0] + '" title="' + x[2] + '">' + x[1] + '</i>'; }).join('');
    if (bd2.innerHTML !== html) bd2.innerHTML = html;
    var on = hasTarget(em);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    return b;
  }

  function placeTiles(container, tiles) {
    tiles.forEach(function (b, i) {
      if (container.children[i] !== b) container.insertBefore(b, container.children[i] || null);
    });
    while (container.children.length > tiles.length) container.lastChild.remove();
  }

  var anaQueued = false;
  function renderAnalysis() {
    if (anaQueued) return;
    anaQueued = true;
    requestAnimationFrame(function () {
      anaQueued = false;
      drawAnalysis();
    });
  }

  function drawAnalysis() {
    var hasChannel = !!ana.channel;
    $('#anaEmpty').hidden = hasChannel;
    $('#anaTabs').hidden = !hasChannel;
    $('#reanalyze').hidden = !hasChannel || ana.historyState === 'loading';
    $('#legend').hidden = !hasChannel;

    var popular = ChannelInfo.rank(ana.stats).slice(0, POPULAR_LIMIT);
    var tab = ana.tab || (ana.stats.size || ana.historyState === 'loading' ? 'popular' : 'channel');
    if (!hasChannel) tab = 'none';
    $$('#anaTabs button').forEach(function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('#popCount').textContent = ana.stats.size ? String(ana.stats.size) : '';
    $('#chCount').textContent = ana.originals.length ? String(ana.originals.length) : '';
    $('#anaPopular').hidden = tab !== 'popular';
    $('#anaChannel').hidden = tab !== 'channel';

    // 状態の一文
    var st = $('#anaStatus');
    var text = '', cls = '';
    if (tab === 'popular') {
      if (ana.originalsState === 'not-found') { text = 'チャンネルが見つかりません。名前を確かめてください'; cls = 'warn'; }
      else if (ana.historyState === 'loading') { text = '過去のコメントを読み込んでいます…'; cls = 'loading'; }
      else if (ana.historyState === 'ok' && ana.history) {
        var h = ana.history;
        text = h.messages
          ? '直近 ' + fmtSpan(h.to - h.from) + 'の ' + h.messages.toLocaleString() + ' 件のコメントから集計しました'
          : '過去のコメントはまだありません';
        if (ana.live) text += '。ライブで +' + ana.live + ' 件';
        if (!ana.stats.size) text += '。スタンプはまだ使われていません';
      } else if (ana.historyState === 'not-joined') {
        text = '過去のコメントの記録はまだありません。今から記録が始まるので、しばらくして ↻ を押してください。ライブのコメントは届くたびに加わります';
        cls = 'warn';
        if (ana.live) text += '。ライブで ' + ana.live + ' 件';
      } else if (ana.historyState === 'error') {
        text = '過去のコメントを読み込めませんでした。↻ でもう一度試せます。ライブのコメントは届くたびに加わります';
        cls = 'warn';
      }
    } else if (tab === 'channel') {
      if (ana.originalsState === 'loading') { text = 'オリジナルスタンプを読み込んでいます…'; cls = 'loading'; }
      else if (ana.originalsState === 'not-found') { text = 'チャンネルが見つかりません。名前を確かめてください'; cls = 'warn'; }
      else if (ana.originalsState === 'error') { text = 'オリジナルスタンプを読み込めませんでした。↻ でもう一度試せます'; cls = 'warn'; }
      else if (ana.originalsState === 'ok') {
        var anim = ana.originals.filter(function (e) { return e.animated; }).length;
        text = ana.originals.length
          ? 'オリジナルスタンプ ' + ana.originals.length + ' 個・うち動くスタンプ ' + anim + ' 個'
          : 'このチャンネルにはオリジナルスタンプがありません';
      }
    }
    st.hidden = !text;
    st.className = 'ana-status' + (cls ? ' ' + cls : '');
    st.textContent = text;

    // よく使われている
    var cache = {};
    $$('#anaPopular .seen-item').forEach(function (b) { cache[b.dataset.id] = b; });
    placeTiles($('#anaPopular'), popular.map(function (s) {
      var o = ana.originals.filter(function (e) { return e.id === s.id; })[0];
      var badges = [];
      if (ana.originalIds.has(s.id)) badges.push(['orig', '★', 'このチャンネルのオリジナル']);
      if (o && o.animated) badges.push(['anim', '動', '動くスタンプ']);
      return emoteTile(cache, s, s.users.size + '人・' + s.uses + '回', badges);
    }));

    // チャンネルのオリジナル（区分ごと）
    var animOnly = $('#animOnly').checked;
    var groupsBox = $('#anaGroups');
    var gcache = {};
    $$('#anaGroups .seen-item').forEach(function (b) { gcache[b.dataset.id] = b; });
    var sections = [];
    ChannelInfo.GROUPS.forEach(function (g) {
      var list = ana.originals.filter(function (e) { return e.group === g.key && (!animOnly || e.animated); });
      if (!list.length) return;
      list.sort(function (a, b) {
        var sa = ana.stats.get(a.id), sb = ana.stats.get(b.id);
        return ((sb ? sb.users.size : 0) - (sa ? sa.users.size : 0)) || (b.animated - a.animated);
      });
      sections.push({ g: g, tiles: list.map(function (e) {
        var s = ana.stats.get(e.id);
        var meta = g.key === 'bits' && e.bitCost ? e.bitCost.toLocaleString() + ' ビッツ'
          : s ? s.users.size + '人が使用' : '';
        return emoteTile(gcache, e, meta, e.animated ? [['anim', '動', '動くスタンプ']] : []);
      }) });
    });
    // 区分の見出しと並びを作り直す（ボタン自体は使い回す）
    var frag = document.createDocumentFragment();
    sections.forEach(function (sec) {
      var head = document.createElement('div');
      head.className = 'grp-head';
      head.textContent = sec.g.label;
      var n = document.createElement('span');
      n.textContent = sec.tiles.length + ' 個';
      head.appendChild(n);
      var grid = document.createElement('div');
      grid.className = 'seen-grid ana-grid';
      sec.tiles.forEach(function (b) { grid.appendChild(b); });
      frag.appendChild(head);
      frag.appendChild(grid);
    });
    if (!sections.length && ana.originalsState === 'ok' && ana.originals.length && animOnly) {
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '動くスタンプはありません。';
      frag.appendChild(p);
    }
    groupsBox.textContent = '';
    groupsBox.appendChild(frag);
  }

  /* ---------- 3. 表示 ---------- */

  var SLIDERS = [
    { id: 'sec', fmt: function (v) { return v + ' 秒'; } },
    { id: 'cool', fmt: function (v) { return v ? v + ' 秒' : 'なし'; } },
    { id: 'size', fmt: function (v) { return v + ' px'; } },
    { id: 'shrink', fmt: function (v) { return Math.round(v * 100) + ' %'; } },
    { id: 'x', fmt: function (v) { return v === 50 ? '中央' : (v < 50 ? '左 ' + (50 - v) : '右 ' + (v - 50)); } },
    { id: 'y', fmt: function (v) { return v + ' px'; } }
  ];

  function paintRange(input) {
    var min = parseFloat(input.min), max = parseFloat(input.max), v = parseFloat(input.value);
    input.style.setProperty('--p', ((v - min) / (max - min) * 100) + '%');
  }

  SLIDERS.forEach(function (s) {
    var input = $('#' + s.id);
    input.addEventListener('input', function () {
      cfg[s.id] = parseFloat(input.value);
      $('#' + s.id + 'Val').textContent = s.fmt(cfg[s.id]);
      paintRange(input);
      changed();
    });
  });

  function renderCool() {
    $('#coolHint').textContent = cfg.cool
      ? '間隔のあいだに同じ人が送ったスタンプは出しません。ほかの人はすぐ出ます。'
      : '同じ人が続けて送ると、そのたびに出ます。';
  }

  $$('#max button').forEach(function (b) {
    b.addEventListener('click', function () {
      cfg.max = parseInt(b.dataset.v, 10);
      renderMax();
      changed();
    });
  });

  function renderMax() {
    $$('#max button').forEach(function (b) {
      var on = parseInt(b.dataset.v, 10) === cfg.max;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('#maxVal').textContent = cfg.max + ' 人';
  }

  ['color', 'sway', 'crayon'].forEach(function (k) {
    $('#' + k).addEventListener('change', function (e) {
      cfg[k] = e.target.checked;
      if (k !== 'sway') renderFonts();
      changed();
    });
  });

  /* ---------- 4. 名前の見た目 ---------- */

  var SAMPLE_NAME = 'ぴあのすき';
  var SAMPLE_COLOR = '#FF69B4';   // 見本の「チャットの名前の色」

  function buildFontTiles() {
    var box = $('#fonts');
    NameStyle.FONTS.forEach(function (f) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'font-tile';
      b.dataset.font = f.key;
      b.setAttribute('role', 'radio');
      var sample = document.createElement('div');
      sample.className = 'sample';
      var nm = NameStyle.make();
      NameStyle.setText(nm, SAMPLE_NAME);
      sample.appendChild(nm);
      var label = document.createElement('span');
      label.className = 'label';
      label.textContent = f.label;
      b.appendChild(sample);
      b.appendChild(label);
      b.addEventListener('click', function () {
        cfg.font = f.key;
        renderFonts();
        changed();
        if (f.key === 'custom') $('#fontname').focus();
      });
      box.appendChild(b);
    });
  }

  // 見本・選択状態・関連する表示をまとめて更新
  function renderFonts() {
    $$('#fonts .font-tile').forEach(function (b) {
      var key = b.dataset.font;
      var on = key === cfg.font;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      var sample = b.querySelector('.sample');
      NameStyle.apply(sample, Object.assign({}, cfg, { font: key }));
      sample.style.setProperty('--accent', cfg.color ? SAMPLE_COLOR : '#f2c6a0');
      var nm = sample.querySelector('.nm');
      nm.style.setProperty('--nm-ink', NameStyle.inkColor(SAMPLE_COLOR, cfg.color));
      if (key === 'custom') NameStyle.setText(nm, cfg.fontname ? SAMPLE_NAME : 'あいう Aa');
    });
    $('#customFont').hidden = cfg.font !== 'custom';
    $$('#plate button').forEach(function (b) {
      var on = b.dataset.plate === cfg.plate;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('#crayon').checked = cfg.crayon;
    $('#colorLabel').textContent = cfg.plate === 'pill' ? '名札をチャットの名前の色で縁どる' : '文字をチャットの名前の色にする';
    renderFontCheck();
  }

  // PC のフォントが見つかるかを知らせる
  function renderFontCheck() {
    var p = $('#fontCheck');
    if (cfg.font !== 'custom') return;
    if (!cfg.fontname) {
      p.className = 'hint';
      p.textContent = 'Windows に入れたフォントの名前を入れてください。フォント一覧に出る名前です。';
      return;
    }
    var ok = NameStyle.isInstalled(cfg.fontname);
    p.className = 'hint ' + (ok ? 'ok' : 'ng');
    p.textContent = ok
      ? '✓ この PC に入っています。OBS でもそのまま使えます。'
      : 'この PC で見つかりません。名前を確かめてください。入れたばかりなら、ブラウザと OBS を開き直すと使えます。';
  }

  var fontnameTimer = null;
  $('#fontname').addEventListener('input', function (e) {
    clearTimeout(fontnameTimer);
    fontnameTimer = setTimeout(function () {
      cfg.fontname = e.target.value.replace(/["\\<>]/g, '').trim();
      renderFonts();
      changed();
    }, 300);
  });

  $$('#plate button').forEach(function (b) {
    b.addEventListener('click', function () {
      cfg.plate = b.dataset.plate;
      renderFonts();
      changed();
    });
  });

  /* ---------- 5. 無視 ---------- */

  $('#ignore').addEventListener('input', function (e) {
    cfg.ignore = e.target.value.split(/[\s,、]+/).map(function (s) { return s.trim().toLowerCase().replace(/^@/, ''); }).filter(Boolean);
    changed();
  });

  /* ---------- プレビュー ---------- */

  $$('.bg-switch button').forEach(function (b) {
    b.addEventListener('click', function () {
      $$('.bg-switch button').forEach(function (o) { o.classList.toggle('on', o === b); });
      $('#screen').className = 'screen bg-' + b.dataset.bg;
    });
  });

  $$('.test-buttons button').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.dataset.act;
      var msg = act === 'one' ? { type: 'teo:test', count: 1 }
        : act === 'four' ? { type: 'teo:test', count: 4 }
          : act === 'same' ? { type: 'teo:same' }
            : { type: 'teo:clear' };
      frame.contentWindow.postMessage(msg, '*');
    });
  });

  /* プレビューで反応するスタンプ */

  $$('#previewMode button').forEach(function (b) {
    b.addEventListener('click', function () {
      previewMode = b.dataset.mode;
      renderMode();
      pushConfig();
    });
  });

  function renderMode() {
    var mode = effectiveMode();
    $$('#previewMode button').forEach(function (b) {
      var on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    var hint = $('#modeHint');
    var n = cfg.emotes.length;
    if (mode === 'all' && !n) {
      hint.innerHTML = 'スタンプを選ぶまでは、<b>チャットのすべてのスタンプ</b>に反応します。';
    } else if (mode === 'all') {
      hint.innerHTML = '確認のため、すべてのスタンプに反応しています。<b>OBS では選んだスタンプだけ</b>です。';
    } else if (!n) {
      hint.innerHTML = 'スタンプが選ばれていないので、まだ何も出ません。';
    } else {
      hint.innerHTML = '<b>OBS と同じ</b>く、選んだ ' + n + ' 個のスタンプだけに反応しています。';
    }
  }

  /* いまのチャット */

  var FEED_LIMIT = 8;

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function addFeed(d) {
    var em = d.picked || (d.emotes && d.emotes[0]);
    if (!em) return;
    var li = document.createElement('li');
    li.className = 'feed-item' + (d.result === 'shown' ? ' shown' : ' dim');

    var now = new Date();
    var time = document.createElement('span');
    time.className = 'feed-time';
    time.textContent = pad2(now.getHours()) + ':' + pad2(now.getMinutes()) + ':' + pad2(now.getSeconds());

    var img = document.createElement('img');
    img.src = TC.emoteUrl(em.id, 'default', '2.0');
    img.alt = em.name;

    var body = document.createElement('div');
    body.className = 'feed-body';
    var name = document.createElement('div');
    name.className = 'feed-name';
    var dot = document.createElement('i');
    if (d.color) dot.style.background = d.color;
    name.appendChild(dot);
    name.appendChild(document.createTextNode(d.name || d.login || ''));
    var emName = document.createElement('div');
    emName.className = 'feed-emote';
    var kinds = new Set(d.emotes.map(function (e) { return e.id; })).size;
    emName.textContent = em.name + (kinds > 1 ? ' ほか' : '');
    body.appendChild(name);
    body.appendChild(emName);

    var side = document.createElement('div');
    side.className = 'feed-side';
    var badge = document.createElement('span');
    badge.className = 'badge' + (d.result === 'shown' ? ' shown' : '');
    badge.textContent = d.result === 'shown' ? 'プレビューに表示' : d.result === 'ignored' ? '無視するユーザー' : d.result === 'cooldown' ? '間隔待ち' : '選んだスタンプ以外';
    side.appendChild(badge);
    if (d.result === 'other' && !hasTarget(em)) {
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'feed-add';
      add.textContent = '＋ 追加';
      add.title = em.name + ' を反応するスタンプに追加';
      add.addEventListener('click', function () {
        addTarget(em.name, em.id);
        add.remove();
        toast(em.name + ' を追加しました');
      });
      side.appendChild(add);
    }

    li.appendChild(time);
    li.appendChild(img);
    li.appendChild(body);
    li.appendChild(side);

    var feed = $('#feed');
    feed.insertBefore(li, feed.firstChild);
    while (feed.children.length > FEED_LIMIT) feed.lastChild.remove();
    $('#feedEmpty').hidden = true;

    if (d.result === 'shown' && !shownSinceConnect++) renderLive();
  }

  /* 大きく表示 */

  // プレビューをウィンドウいっぱいに広げる。使えるときはブラウザの全画面にもする。
  function setExpanded(on) {
    var screen = $('#screen');
    var btn = $('#fullscreen');
    screen.classList.toggle('expanded', on);
    document.body.classList.toggle('no-scroll', on);
    btn.title = on ? '元の大きさに戻す。Esc でも戻ります' : '大きく表示。Esc で戻ります';
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = on
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      var p = document.documentElement.requestFullscreen();
      if (p && p.catch) p.catch(function () { /* 全画面が使えなくても、ウィンドウいっぱいで表示する */ });
    }
    if (!on && document.fullscreenElement && document.exitFullscreen) {
      var q = document.exitFullscreen();
      if (q && q.catch) q.catch(function () { /* noop */ });
    }
  }

  $('#fullscreen').addEventListener('click', function () {
    setExpanded(!$('#screen').classList.contains('expanded'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && $('#screen').classList.contains('expanded')) setExpanded(false);
  });
  document.addEventListener('fullscreenchange', function () {
    // ブラウザの全画面が Esc などで解除されたら、こちらも戻す
    if (!document.fullscreenElement && $('#screen').classList.contains('expanded')) setExpanded(false);
  });

  window.addEventListener('message', function (e) {
    if (e.source !== frame.contentWindow) return;
    var d = e.data || {};
    if (d.type === 'teo:ready') { frameReady = true; pushConfig(); }
    else if (d.type === 'teo:status') setStatus(d.state, d.detail);
    else if (d.type === 'teo:chat') { onLiveChat(d); addFeed(d); }
    else if (d.type === 'teo:waiting') toast(d.name + ' は間隔待ちです。あと ' + d.sec + ' 秒で出せます');
  });

  /* ---------- 置き方（スタンプの部分だけ／画面全体） ---------- */

  $$('#area button').forEach(function (b) {
    b.addEventListener('click', function () {
      cfg.area = b.dataset.area;
      changed();
    });
  });

  function renderArea() {
    $$('#area button').forEach(function (b) {
      var on = b.dataset.area === cfg.area;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('#screenOnly').hidden = cfg.area !== 'screen';
    var sz = OC.stripSize(cfg);
    $('#areaHint').innerHTML = cfg.area === 'screen'
      ? 'OBS のソースを画面全体の大きさにして、並びの位置を下の横位置と高さで決めます。'
      : 'OBS のソースを、スタンプが並ぶ帯の大きさにします。帯は OBS で好きな場所に置けて、並びはいつも帯の真ん中にそろいます。';
    layoutFrame();
  }

  // プレビュー：帯のときは、OBS のソースと同じ大きさの枠を 1920x1080 の画面に縮めて置く
  function layoutFrame() {
    var screen = $('#screen');
    var label = $('#stripLabel');
    var w = screen.clientWidth, h = screen.clientHeight;
    if (cfg.area === 'screen' || !w) {
      screen.classList.remove('strip');
      frame.removeAttribute('style');
      label.hidden = true;
      return;
    }
    var sz = OC.stripSize(cfg);
    var k = Math.min(w / 1920, h / 1080);
    var fw = sz.w * k, fh = sz.h * k;
    var left = (w - fw) / 2;
    var top = h - fh - h * 0.05;
    screen.classList.add('strip');
    frame.style.width = sz.w + 'px';
    frame.style.height = sz.h + 'px';
    frame.style.left = left + 'px';
    frame.style.top = top + 'px';
    frame.style.transform = 'scale(' + k + ')';
    label.hidden = false;
    label.textContent = 'OBS のソース ' + sz.w + ' × ' + sz.h;
    label.style.left = left + 'px';
    label.style.top = Math.max(4, top - 24) + 'px';
  }

  /* ---------- OBS へ自動で反映（このフォルダの overlay-settings.js に書き込む） ---------- */

  var SYNC_FILE = 'overlay-settings.js';
  var sync = { dir: null, state: 'off', savedAt: null, error: '' };

  function idb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('twitch-emote-overlay', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function idbGet(key) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var q = db.transaction('kv').objectStore('kv').get(key);
        q.onsuccess = function () { res(q.result); };
        q.onerror = function () { rej(q.error); };
      });
    });
  }
  function idbSet(key, value) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(value, key);
        tx.oncomplete = function () { res(); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }

  function settingsFileText() {
    return '// このファイルは settings.html（設定画面）が自動で書き換えます。\n' +
      '// OBS のオーバーレイは数秒ごとにこれを読み直して、表示に反映します。\n' +
      'window.__overlaySettings && window.__overlaySettings(' + JSON.stringify(OC.buildQuery(cfg)) + ');\n';
  }

  function initSync() {
    if (!window.showDirectoryPicker || !window.indexedDB) {
      sync.state = 'unsupported';
      renderSync();
      return;
    }
    idbGet('dir').then(function (dir) {
      if (!dir) { sync.state = 'off'; renderSync(); return; }
      sync.dir = dir;
      return dir.queryPermission({ mode: 'readwrite' }).then(function (p) {
        sync.state = p === 'granted' ? 'on' : 'need-permission';
        renderSync();
        if (sync.state === 'on') writeSettings();
      });
    }).catch(function () { sync.state = 'off'; renderSync(); });
  }

  function useFolder(dir) {
    return dir.getFileHandle('overlay.html').then(function () {
      sync.dir = dir;
      sync.state = 'on';
      sync.error = '';
      return idbSet('dir', dir).catch(function () { /* 保存できなくても今回は使える */ });
    }, function () {
      sync.state = 'error';
      sync.error = '選んだフォルダに overlay.html がありません。この設定画面が入っている twitch-emote-overlay フォルダを選んでください。';
    }).then(function () {
      renderSync();
      renderUrl();
      if (sync.state === 'on') { writeSettings(); toast('OBS へ自動で反映するようにしました'); }
    });
  }

  $('#syncBtn').addEventListener('click', function () {
    // 前に選んだフォルダがあれば、許可をもらい直すだけ
    if (sync.dir && sync.state === 'need-permission') {
      sync.dir.requestPermission({ mode: 'readwrite' }).then(function (p) {
        if (p === 'granted') useFolder(sync.dir);
      });
      return;
    }
    window.showDirectoryPicker({ id: 'twitch-emote-overlay', mode: 'readwrite' }).then(useFolder, function (e) {
      if (e && e.name === 'AbortError') return;   // 選ぶのをやめた
      sync.state = 'error';
      sync.error = 'フォルダへの書き込みを許可できませんでした。もう一度試してください。';
      renderSync();
    });
  });

  var writeTimer = null;
  function scheduleWrite() {
    if (sync.state !== 'on') return;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(writeSettings, 400);
  }

  function writeSettings() {
    if (!sync.dir || sync.state !== 'on') return Promise.resolve();
    return sync.dir.getFileHandle(SYNC_FILE, { create: true }).then(function (fh) {
      return fh.createWritable();
    }).then(function (w) {
      return w.write(settingsFileText()).then(function () { return w.close(); });
    }).then(function () {
      sync.savedAt = new Date();
      renderSync();
    }, function (e) {
      sync.state = 'error';
      sync.error = '設定ファイルに書き込めませんでした。フォルダを選び直してください。';
      renderSync();
      renderUrl();
    });
  }

  function renderSync() {
    var box = $('#sync');
    var t = sync.savedAt;
    var at = t ? pad2(t.getHours()) + ':' + pad2(t.getMinutes()) + ':' + pad2(t.getSeconds()) : '';
    var view = {
      unsupported: ['このブラウザでは自動で反映できません',
        'Chrome か Edge で開くと使えます。それまでは、設定を変えたら URL を貼り替えてください。', ''],
      off: ['OBS への自動反映：オフ',
        'このフォルダへの保存を一度許可すると、設定を変えるたびに OBS へ自動で反映されます。選ぶのは、この設定画面が入っているフォルダです。',
        '保存を許可する'],
      'need-permission': ['OBS への自動反映：一時停止中',
        'ブラウザを開き直したので、もう一度だけ許可が必要です。', '自動反映を再開'],
      on: ['✓ OBS へ自動で反映しています',
        (at ? '最後の保存 ' + at + '。' : '') + 'OBS には数秒で反映されます。', ''],
      error: ['自動で反映できませんでした', sync.error, 'フォルダを選び直す']
    }[sync.state];
    box.dataset.state = sync.state;
    $('#syncTitle').textContent = view[0];
    $('#syncSub').textContent = view[1];
    $('#syncBtn').textContent = view[2];
    $('#syncBtn').hidden = !view[2];
    renderUrl();
  }

  /* ---------- OBS と連携している Twitch アカウント ---------- */

  var obsAccount = window.__obsAccountInfo && window.__obsAccountInfo.name
    ? TC.normalizeChannel(window.__obsAccountInfo.name) : '';
  var autoPickFor = '';   // このチャンネルのオリジナルを、読み込めたら自動で選ぶ

  function renderObsAccount() {
    $('#obsAccount').hidden = !obsAccount;
    $('#obsAccountName').textContent = obsAccount;
    var same = obsAccount && cfg.channel === obsAccount;
    $('#useObsAccount').disabled = !!same;
    $('#useObsAccount').textContent = same ? '設定済み' : 'このチャンネルにする';
    // bat から開いたが連携が無い／bat を使わずに開いた、で案内を分ける
    $('#obsAccountHint').textContent = obsAccount ? ''
      : window.__obsAccountInfo
        ? 'この PC の OBS では Twitch アカウントが連携されていないので、自動では入りません。OBS の 設定 → 配信 → アカウント接続 で連携できます。'
        : '「設定を開く.bat」から開くと、OBS と連携している Twitch アカウントが自動で入ります。';
  }

  $('#useObsAccount').addEventListener('click', function () {
    if (!obsAccount) return;
    channelInput.value = obsAccount;
    cfg.channel = obsAccount;
    autoPickFor = cfg.emotes.length ? '' : obsAccount;
    setStatus('connecting');
    changed();
    analyze(obsAccount);
    renderObsAccount();
  });

  // OBS のアカウントのチャンネルで、まだ何も選んでいなければ、オリジナルスタンプを全部選ぶ
  function maybeAutoPick() {
    if (!autoPickFor || autoPickFor !== ana.channel || cfg.emotes.length || !ana.originals.length) return;
    autoPickFor = '';
    pickMany(ana.originals);
    toast(obsAccount + ' のオリジナルスタンプを ' + ana.originals.length + ' 個選びました');
  }

  /* まとめて選ぶ・外す */

  function pickMany(list) {
    var added = 0;
    list.forEach(function (e) {
      if (hasTarget(e)) return;
      cfg.emotes.push({ name: e.name, id: e.id || '' });
      added++;
    });
    if (added) { renderTargets(); renderAnalysis(); changed(); }
    return added;
  }

  $('#pickAll').addEventListener('click', function () {
    var n = pickMany(ana.originals);
    toast(n ? 'オリジナルスタンプを ' + n + ' 個追加しました' : 'すでに全部選んであります');
  });
  $('#pickAnim').addEventListener('click', function () {
    var list = ana.originals.filter(function (e) { return e.animated; });
    var n = pickMany(list);
    toast(!list.length ? '動くスタンプはありません' : n ? '動くスタンプを ' + n + ' 個追加しました' : 'すでに全部選んであります');
  });
  $('#unpickAll').addEventListener('click', function () {
    if (!cfg.emotes.length) return;
    cfg.emotes = [];
    renderTargets();
    renderAnalysis();
    changed();
    toast('選んだスタンプを全部外しました');
  });

  /* ---------- OBS 用 URL ---------- */

  // ふだんは短い固定の URL（設定はファイルから読む）。
  // 自動で反映できないブラウザのときだけ、設定入りの URL（file=0 でファイルを読まない）。
  function obsUrl() {
    return sync.state === 'unsupported' ? overlayBase() + OC.buildQuery(cfg) + '&file=0' : overlayBase();
  }

  function renderUrl() {
    $('#url').value = obsUrl();
    var note = $('#urlNote');
    note.classList.toggle('warn-text', sync.state !== 'on' && sync.state !== 'unsupported');
    note.textContent = sync.state === 'on'
      ? 'この URL は設定を変えても変わりません。貼り替えは不要です。'
      : sync.state === 'unsupported'
        ? 'このブラウザでは自動で反映できないので、設定を変えたらこの URL を貼り替えてください。'
        : '⚠ まだ OBS には反映されません。上の「' + ($('#syncBtn').textContent || '保存を許可する') + '」を押してください。';
    var size = cfg.area === 'screen' ? { w: 1920, h: 1080 } : OC.stripSize(cfg);
    $('#obsW').textContent = size.w;
    $('#obsH').textContent = size.h;
    $('#dragStep').hidden = cfg.area === 'screen';
    var warns = [];
    if (!cfg.channel) warns.push('チャンネル名を入れてください。');
    if (!cfg.emotes.length) warns.push('反応するスタンプを1つ以上選んでください。');
    var w = $('#urlWarn');
    w.hidden = !warns.length;
    w.textContent = warns.join(' ');
  }

  var copyTimer = null;
  $('#copy').addEventListener('click', function () {
    var btn = $('#copy');
    var url = obsUrl();
    function done() {
      btn.textContent = 'コピーしました ✓';
      btn.classList.add('done');
      clearTimeout(copyTimer);
      copyTimer = setTimeout(function () { btn.textContent = 'コピー'; btn.classList.remove('done'); }, 1800);
    }
    function fallback() {
      var input = $('#url');
      input.focus();
      input.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('URL を選択しました。Ctrl+C でコピーしてください'); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, fallback);
    else fallback();
  });
  $('#url').addEventListener('focus', function (e) { e.target.select(); });

  $('#import').addEventListener('click', function () {
    var v = $('#importUrl').value.trim();
    var qi = v.indexOf('?');
    if (qi < 0) { toast('URL に設定が見つかりません'); return; }
    cfg = clean(OC.parseConfig(v.slice(qi)));
    $('#importUrl').value = '';
    fillForm();
    setStatus(cfg.channel ? 'connecting' : 'idle');
    changed();
    analyze(cfg.channel);
    toast('URL から設定を読み込みました');
  });

  var toastTimer = null;
  function toast(text) {
    var t = $('#toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  /* ---------- 初期表示 ---------- */

  function fillForm() {
    channelInput.value = cfg.channel;
    SLIDERS.forEach(function (s) {
      var input = $('#' + s.id);
      input.value = cfg[s.id];
      $('#' + s.id + 'Val').textContent = s.fmt(cfg[s.id]);
      paintRange(input);
    });
    renderMax();
    $('#color').checked = cfg.color;
    $('#sway').checked = cfg.sway;
    $('#fontname').value = cfg.fontname;
    $('#ignore').value = cfg.ignore.join(', ');
    renderTargets();
    renderAnalysis();
    renderUrl();
    renderMode();
    renderFonts();
    renderArea();
    renderCool();
    renderObsAccount();
  }

  // どの版のプログラムが動いているか
  $('#appSource').textContent = window.__devFileBase ? 'プログラムは開発中の版です。'
    : window.__appSource === 'remote' ? 'プログラムは GitHub の最新版です。' + (window.__appVersion ? '版 ' + window.__appVersion : '')
      : 'プログラムはこの PC の版です。ネットにつながると、次に開いたとき最新版になります。';

  NameStyle.install(document);
  buildFontTiles();
  // OBS と連携しているアカウントがあり、チャンネルが空なら、そのアカウントを使う
  if (!cfg.channel && obsAccount) {
    cfg.channel = obsAccount;
    autoPickFor = obsAccount;
  }
  fillForm();
  setStatus(cfg.channel ? 'connecting' : 'idle');
  analyze(cfg.channel);
  initSync();
  if (window.ResizeObserver) new ResizeObserver(function () { layoutFrame(); }).observe($('#screen'));
  frame.src = 'overlay.html' + previewQuery();
})();
