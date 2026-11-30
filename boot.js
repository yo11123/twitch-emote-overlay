/*
 * boot.js — 入口（overlay.html / settings.html から読む）
 *
 * 1. GitHub に置いた最新版（app/）を読み込んで、このページの中に組み立てる
 *    → 作者が更新すると、渡した人の側も、次に開いたとき（OBS なら再読み込みのとき）に新しくなる
 * 2. GitHub に届かないとき（ネットが無い等）は、この PC にある app/ の版を開く
 *
 * このページ自体は file:/// のまま動くので、この PC の設定ファイル（overlay-settings.js）や
 * OBS のアカウント名（obs-account.js）も、今までどおり読める。
 */
(function () {
  'use strict';

  var REMOTE = 'https://yo11123.github.io/twitch-emote-overlay/';
  var TIMEOUT = 4000;
  var PAGE = document.documentElement.getAttribute('data-page');   // 'overlay' か 'settings'
  var HERE = new URL('./', location.href).href;
  var params = new URLSearchParams(location.search);
  var isDev = /^https?:$/.test(location.protocol) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);

  // この PC に置くファイル（設定・アカウント名）の場所
  window.__dataBase = HERE;

  function fetchText(url) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT);
    return fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined }).then(function (r) {
      clearTimeout(t);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }, function (e) { clearTimeout(t); throw e; });
  }

  function domReady() {
    return new Promise(function (r) {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', r);
      else r();
    });
  }

  // 読み込んだページを、このページの中に組み立てる
  function render(html, base, query) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    if (doc.title) document.title = doc.title;
    var abs = function (u) { return /^(data:|https?:|file:|#)/i.test(u) ? u : new URL(u, base).href + query; };

    Array.prototype.forEach.call(doc.head.children, function (n) {
      var tag = n.tagName;
      if (tag === 'LINK') {
        var l = document.createElement('link');
        Array.prototype.forEach.call(n.attributes, function (a) { l.setAttribute(a.name, a.value); });
        if (n.getAttribute('href')) l.href = abs(n.getAttribute('href'));
        document.head.appendChild(l);
      } else if (tag === 'STYLE') {
        document.head.appendChild(document.importNode(n, true));
      }
    });

    var scripts = Array.prototype.slice.call(doc.querySelectorAll('script'));
    scripts.forEach(function (s) { s.parentNode.removeChild(s); });
    document.body.innerHTML = doc.body.innerHTML;
    Array.prototype.forEach.call(doc.body.attributes, function (a) { document.body.setAttribute(a.name, a.value); });

    // スクリプトは順番に動かす（data-local は、この PC のファイルを読む）
    (function next(i) {
      if (i >= scripts.length) return;
      var s = scripts[i];
      var el = document.createElement('script');
      var src = s.getAttribute('src');
      if (src) {
        el.src = s.hasAttribute('data-local') ? HERE + src.split('/').pop() : abs(src);
        el.onload = el.onerror = function () { next(i + 1); };
        document.body.appendChild(el);
      } else {
        el.textContent = s.textContent;
        document.body.appendChild(el);
        next(i + 1);
      }
    })(0);
  }

  // この PC の版を開く
  function useLocal() {
    window.__appSource = 'local';
    if (isDev) {
      // 開発用サーバーでは、手元の app/ を同じ方法で組み立てる（ライブ更新が効くように）
      return fetchText(HERE + 'app/' + PAGE + '.html').then(function (html) {
        return domReady().then(function () { render(html, HERE + 'app/', ''); });
      });
    }
    location.replace('app/' + PAGE + '.html' + location.search + location.hash);
  }

  if (isDev || params.get('local') === '1') { useLocal(); return; }

  // GitHub の最新版
  fetchText(REMOTE + 'version.json?t=' + Date.now()).then(function (text) {
    var v = (JSON.parse(text).version || '') + '';
    var query = v ? '?v=' + encodeURIComponent(v) : '';
    return fetchText(REMOTE + 'app/' + PAGE + '.html' + query).then(function (html) {
      window.__appSource = 'remote';
      window.__appVersion = v;
      return domReady().then(function () { render(html, REMOTE + 'app/', query); });
    });
  }).catch(useLocal);
})();
