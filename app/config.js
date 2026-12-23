/*
 * config.js
 * オーバーレイの設定 ⇔ URL のクエリ文字列。overlay.html と settings.html の両方で使う。
 */
(function (root) {
  'use strict';

  var DEFAULT_IGNORE = 'nightbot,streamelements,streamlabs,moobot,fossabot,wizebot,sery_bot';

  var DEFAULTS = {
    channel: '',
    emotes: [],          // [{ name: 'chan3Hello', id: 'emotesv2_...' }]（id は分かるときだけ）
    max: 4,              // 同時に並ぶ最大人数
    sec: 10,             // 1人あたりの表示秒数
    cool: 0,             // 同じ人が次に出るまでの間隔(秒)。0 なら送るたびに出す
    size: 140,           // 最新の人のスタンプの大きさ(px, 1920x1080 基準)
    shrink: 0.82,        // 1つ古くなるごとの縮小率
    x: 50,               // 並びの真ん中の横位置(画面幅の%。画面全体のとき)
    y: 40,               // 画面下からの高さ(px)
    color: true,         // チャットの名前の色を使う（文字だけ：文字の色／白い名札：縁の色）
    sway: true,          // 静止スタンプをゆらゆら揺らす
    font: 'yomogi',      // 名前のフォント（name-style.js の FONTS の key）
    fontname: '',        // font=custom のときの、PC に入っているフォント名
    crayon: true,        // クレヨンのかすれ
    plate: 'clear',      // 名前の背景：clear（透明・文字だけ）／ pill（白い名札）
    area: 'strip',       // 置き方：strip（スタンプの部分だけ。OBS のソースを帯の大きさに）／ screen（画面全体 1920x1080）
    ignore: DEFAULT_IGNORE.split(',')
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function parseConfig(search) {
    var p = new URLSearchParams(search || '');
    function num(k, d, lo, hi) {
      var v = parseFloat(p.get(k));
      return isFinite(v) ? clamp(v, lo, hi) : d;
    }
    function bool(k, d) {
      return p.has(k) ? !/^(0|false|off|no)$/i.test(p.get(k)) : d;
    }
    var normalize = (root.TwitchChat && root.TwitchChat.normalizeChannel) || function (s) { return String(s || '').toLowerCase(); };
    var emotes = (p.get('emotes') || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean)
      .map(function (s) {
        var i = s.indexOf(':');
        return i < 0 ? { name: s, id: '' } : { name: s.slice(0, i), id: s.slice(i + 1) };
      });
    var ignore = (p.has('ignore') ? p.get('ignore') : DEFAULT_IGNORE).split(',')
      .map(function (s) { return s.trim().toLowerCase().replace(/^@/, ''); }).filter(Boolean);
    return {
      channel: normalize(p.get('channel') || ''),
      emotes: emotes,
      max: Math.round(num('max', DEFAULTS.max, 1, 8)),
      sec: num('sec', DEFAULTS.sec, 2, 120),
      cool: num('cool', DEFAULTS.cool, 0, 600),
      size: Math.round(num('size', DEFAULTS.size, 48, 400)),
      shrink: num('shrink', DEFAULTS.shrink, 0.5, 1),
      x: num('x', DEFAULTS.x, 0, 100),
      y: Math.round(num('y', DEFAULTS.y, 0, 1000)),
      color: bool('color', DEFAULTS.color),
      sway: bool('sway', DEFAULTS.sway),
      font: /^[a-z]{1,16}$/.test(p.get('font') || '') ? p.get('font') : DEFAULTS.font,
      fontname: (p.get('fontname') || '').replace(/["\\<>]/g, '').trim().slice(0, 80),
      crayon: bool('crayon', DEFAULTS.crayon),
      plate: p.get('plate') === 'pill' ? 'pill' : DEFAULTS.plate,
      area: p.get('area') === 'screen' ? 'screen' : DEFAULTS.area,
      ignore: ignore,
      // 以下は URL に入れない（確認用）
      all: bool('all', false),
      demo: bool('demo', false),
      debug: bool('debug', false),
      preview: bool('preview', false)
    };
  }

  // 見やすさのため , と : はエスケープしない
  function enc(v) {
    return encodeURIComponent(String(v)).replace(/%2C/gi, ',').replace(/%3A/gi, ':');
  }

  function buildQuery(cfg) {
    var parts = [];
    parts.push('channel=' + enc(cfg.channel || ''));
    parts.push('emotes=' + enc((cfg.emotes || []).map(function (e) { return e.id ? e.name + ':' + e.id : e.name; }).join(',')));
    if (cfg.max !== DEFAULTS.max) parts.push('max=' + cfg.max);
    if (cfg.sec !== DEFAULTS.sec) parts.push('sec=' + cfg.sec);
    if (cfg.cool) parts.push('cool=' + cfg.cool);
    if (cfg.size !== DEFAULTS.size) parts.push('size=' + cfg.size);
    if (cfg.shrink !== DEFAULTS.shrink) parts.push('shrink=' + cfg.shrink);
    if (cfg.x !== DEFAULTS.x) parts.push('x=' + cfg.x);
    if (cfg.y !== DEFAULTS.y) parts.push('y=' + cfg.y);
    if (cfg.color !== DEFAULTS.color) parts.push('color=' + (cfg.color ? 1 : 0));
    if (cfg.sway !== DEFAULTS.sway) parts.push('sway=' + (cfg.sway ? 1 : 0));
    if (cfg.font && cfg.font !== DEFAULTS.font) parts.push('font=' + enc(cfg.font));
    if (cfg.font === 'custom' && cfg.fontname) parts.push('fontname=' + enc(cfg.fontname));
    if (cfg.crayon === false) parts.push('crayon=0');
    if (cfg.plate === 'pill') parts.push('plate=pill');
    if (cfg.area === 'screen') parts.push('area=screen');
    var ign = (cfg.ignore || []).join(',');
    if (ign !== DEFAULTS.ignore.join(',')) parts.push('ignore=' + enc(ign));
    if (cfg.all) parts.push('all=1');
    if (cfg.demo) parts.push('demo=1');
    if (cfg.debug) parts.push('debug=1');
    if (cfg.preview) parts.push('preview=1');
    return '?' + parts.join('&');
  }

  // 「スタンプの部分だけ」の帯の作り（スタンプの大きさ S に対する倍率）
  var STRIP = {
    slot: 1.45,    // 1人分の幅（名前を含めたおおよそ）
    gap: 0.1,      // 人と人のすき間
    pad: 0.15,     // 左右の余白
    bottom: 0.04,  // 下の余白
    height: 1.85   // 高さ（スタンプ＋名前＋キラキラが舞う上の余白）
  };

  // OBS のブラウザソースに入れる、おすすめの幅・高さ（px）
  function stripSize(cfg) {
    var S = cfg.size, w = 0;
    for (var i = 0; i < cfg.max; i++) w += S * (STRIP.slot + STRIP.gap) * Math.pow(cfg.shrink, i);
    w += S * STRIP.pad * 2;
    return { w: Math.ceil(w / 10) * 10, h: Math.ceil(S * STRIP.height / 10) * 10 };
  }

  var api = { DEFAULTS: DEFAULTS, DEFAULT_IGNORE: DEFAULT_IGNORE, STRIP: STRIP, stripSize: stripSize, parseConfig: parseConfig, buildQuery: buildQuery };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OverlayConfig = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
