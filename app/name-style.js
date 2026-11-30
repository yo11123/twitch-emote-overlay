/*
 * name-style.js — 名前の見た目（フォント・クレヨンのかすれ・透明背景／白い名札）
 * overlay.html（配信画面）と settings.html（見本）の両方で使う。
 */
(function (root) {
  'use strict';

  // 使えるフォント（Google Fonts。配信や商用でも使える OFL ライセンス）
  var FONTS = [
    // bold: 線の細いフォントは、色の線を太らせて白い縁どりに負けないようにする（em）
    { key: 'yomogi',  label: 'よもぎ',            family: 'Yomogi',            weight: 400, bold: 0.065 },
    { key: 'magic',   label: '油性マジック',     family: 'Yusei Magic',       weight: 400, bold: 0.015 },
    { key: 'mochi',   label: 'もちっとポップ',   family: 'Mochiy Pop One',    weight: 400, bold: 0 },
    { key: 'pop',     label: 'はちまるポップ',   family: 'Hachi Maru Pop',    weight: 400, bold: 0.05 },
    { key: 'kiwi',    label: 'キウイまる',       family: 'Kiwi Maru',         weight: 500, bold: 0.05 },
    { key: 'rounded', label: 'まるゴシック',     family: 'M PLUS Rounded 1c', weight: 800, bold: 0 },
    { key: 'custom',  label: 'PC のフォント',    family: '',                  weight: 400, bold: 0.02 }
  ];
  var DEFAULT_KEY = 'yomogi';
  var DEFAULT_INK = '#5b4636';   // 名前の色が無い人の文字色（ココア色）
  var FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Yusei+Magic&family=Mochiy+Pop+One' +
    '&family=Hachi+Maru+Pop&family=Kiwi+Maru:wght@500&family=Yomogi&family=M+PLUS+Rounded+1c:wght@800&display=swap';

  function font(key) {
    for (var i = 0; i < FONTS.length; i++) if (FONTS[i].key === key) return FONTS[i];
    return font(DEFAULT_KEY);
  }

  // CSS の font-family 値。PC のフォントは名前をそのまま使う
  function familyCss(key, customName) {
    var f = font(key);
    var name = f.key === 'custom' ? String(customName || '').replace(/["\\]/g, '').trim() : f.family;
    return (name ? '"' + name + '", ' : '') + '"Yu Gothic UI", "Meiryo", sans-serif';
  }

  // チャットの名前の色を、白い縁の上で読める濃さにそろえる
  function inkColor(hex, useChatColor) {
    if (!useChatColor || !/^#[0-9a-f]{6}$/i.test(hex || '')) return DEFAULT_INK;
    var r = parseInt(hex.substr(1, 2), 16) / 255;
    var g = parseInt(hex.substr(3, 2), 16) / 255;
    var b = parseInt(hex.substr(5, 2), 16) / 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    var l = (max + min) / 2, s = 0, h = 0;
    if (d) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h /= 6;
    }
    l = Math.min(l, 0.47);
    return 'hsl(' + Math.round(h * 360) + ',' + Math.round(s * 100) + '%,' + Math.round(l * 100) + '%)';
  }

  // 根元の要素に、フォント・かすれ・背景の設定を反映する
  function apply(rootEl, cfg) {
    var f = font(cfg.font);
    rootEl.style.setProperty('--nm-font', familyCss(f.key, cfg.fontname));
    rootEl.style.setProperty('--nm-weight', String(f.weight));
    rootEl.style.setProperty('--nm-bold', f.bold + 'em');
    rootEl.classList.toggle('nm-crayon', !!cfg.crayon);
    rootEl.classList.toggle('nm-pill', cfg.plate === 'pill');
    rootEl.classList.toggle('nm-clear', cfg.plate !== 'pill');
  }

  // 名前の要素（縁どり用と色用の2枚重ね）
  function make(cls) {
    var el = document.createElement('div');
    el.className = 'nm' + (cls ? ' ' + cls : '');
    var ol = document.createElement('span');
    ol.className = 'nm-ol';
    ol.setAttribute('aria-hidden', 'true');
    var fill = document.createElement('span');
    fill.className = 'nm-fill';
    el.appendChild(ol);
    el.appendChild(fill);
    return el;
  }

  function setText(el, text) {
    el.firstChild.textContent = text;
    el.lastChild.textContent = text;
  }

  // フォントとクレヨンのフィルターを、ページに1回だけ入れる
  function install(doc) {
    doc = doc || document;
    if (doc.getElementById('nm-filters')) return;
    var link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = FONTS_CSS;
    doc.head.appendChild(link);
    var wrap = doc.createElement('div');
    wrap.innerHTML =
      '<svg id="nm-filters" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">' +
      // 縁どり：ふちを少しだけガタつかせる
      '<filter id="nm-rough" x="-5%" y="-20%" width="110%" height="140%">' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="2" seed="4" result="n"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="n" scale="1.6" xChannelSelector="R" yChannelSelector="G"/>' +
      '</filter>' +
      // 色の部分：ふちのガタつき＋横長の紙の目でかすれさせる
      '<filter id="nm-crayon" x="-5%" y="-20%" width="110%" height="140%" color-interpolation-filters="sRGB">' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.6" numOctaves="2" seed="7" result="n1"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="n1" scale="1.8" xChannelSelector="R" yChannelSelector="G" result="rough"/>' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.9 0.22" numOctaves="3" seed="11" result="n2"/>' +
      '<feColorMatrix in="n2" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.3 2.1" result="grain"/>' +
      '<feComposite in="rough" in2="grain" operator="in"/>' +
      '</filter></svg>';
    doc.body.appendChild(wrap.firstChild);
  }

  // PC にそのフォントが入っているか（入っていないと代わりの字形で測った幅と同じになる）
  function isInstalled(name) {
    name = String(name || '').replace(/["\\]/g, '').trim();
    if (!name) return false;
    var c = document.createElement('canvas').getContext('2d');
    var sample = 'あいうえおABCxyz0123';
    return ['monospace', 'serif'].some(function (base) {
      c.font = '40px ' + base;
      var w0 = c.measureText(sample).width;
      c.font = '40px "' + name + '", ' + base;
      return c.measureText(sample).width !== w0;
    });
  }

  root.NameStyle = {
    FONTS: FONTS,
    DEFAULT_KEY: DEFAULT_KEY,
    font: font,
    familyCss: familyCss,
    inkColor: inkColor,
    apply: apply,
    make: make,
    setText: setText,
    install: install,
    isInstalled: isInstalled
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
