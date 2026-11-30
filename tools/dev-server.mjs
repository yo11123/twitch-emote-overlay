// 開発用のライブプレビューサーバー（依存パッケージなし）
//   node tools/dev-server.mjs [port]
// ・このフォルダのファイルを http://localhost:<port>/ で配る
// ・ファイルを保存すると自動で反映（CSS はページを読み直さずに差し替え、HTML/JS はページを読み直す）
// ・読み直してもスクロール位置を保つ
// ・設定画面の「OBS に貼る URL」は、開発中でも本番と同じ file:/// の URL を出す
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.argv[2] || process.env.PORT || 8417);
const FILE_BASE = pathToFileURL(ROOT + path.sep).href;   // 例: file:///C:/…/twitch-emote-overlay/

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8'
};

// 変更を見張らないもの（設定画面や bat が書き換えるファイル、配布物、テスト）
const IGNORE = /(^|[\\/])(overlay-settings\.js|obs-account\.js|dist|test|node_modules|\.claude|\.git)([\\/]|$)/;

const clients = new Set();

const CLIENT = `
(function () {
  var KEY = '__live_scroll:' + location.pathname;
  var saved = sessionStorage.getItem(KEY);
  if (saved) {
    sessionStorage.removeItem(KEY);
    var y = +saved;
    window.addEventListener('load', function () { window.scrollTo(0, y); setTimeout(function () { window.scrollTo(0, y); }, 300); });
  }
  function badge(text) {
    var b = document.getElementById('__live_badge');
    if (!b) {
      b = document.createElement('div');
      b.id = '__live_badge';
      b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;padding:5px 11px;border-radius:999px;background:rgba(20,22,31,.85);color:#9ef0b8;font:700 12px/1.2 "Yu Gothic UI",sans-serif;pointer-events:none;transition:opacity .4s';
      document.body.appendChild(b);
    }
    b.textContent = text;
    b.style.opacity = '1';
    clearTimeout(b._t);
    b._t = setTimeout(function () { b.style.opacity = '0'; }, 1600);
  }
  var es = new EventSource('/__live');
  es.onmessage = function (ev) {
    var d = JSON.parse(ev.data);
    if (d.type === 'css') {
      // CSS だけならページを読み直さずに差し替える
      var links = document.querySelectorAll('link[rel="stylesheet"]');
      var hit = false;
      links.forEach(function (l) {
        var u = new URL(l.href, location.href);
        if (u.origin === location.origin && u.pathname.replace(/^\\//, '') === d.file) {
          u.searchParams.set('__v', Date.now());
          l.href = u.href;
          hit = true;
        }
      });
      // プレビューの iframe（overlay.html）にも同じ CSS があれば差し替える
      document.querySelectorAll('iframe').forEach(function (f) {
        try { f.contentWindow.postMessage({ type: '__live_css', file: d.file }, '*'); } catch (e) {}
      });
      if (hit) { badge('見た目を更新しました（' + d.file + '）'); return; }
    }
    if (d.type === 'css' || d.type === 'reload') {
      sessionStorage.setItem(KEY, String(window.scrollY));
      location.reload();
    }
  };
  window.addEventListener('message', function (ev) {
    var d = ev.data || {};
    if (d.type !== '__live_css') return;
    document.querySelectorAll('link[rel="stylesheet"]').forEach(function (l) {
      var u = new URL(l.href, location.href);
      if (u.origin === location.origin && u.pathname.replace(/^\\//, '') === d.file) { u.searchParams.set('__v', Date.now()); l.href = u.href; }
    });
  });
})();
`;

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/__live') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(': connected\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url.pathname === '/__live.js') return send(res, 200, TYPES['.js'], CLIENT);

  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'settings.html';
  const file = path.resolve(ROOT, rel);
  if (!file.startsWith(ROOT)) return send(res, 403, 'text/plain', 'forbidden');
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, 'text/plain; charset=utf-8', 'not found: ' + rel);
    const ext = path.extname(file).toLowerCase();
    if (ext === '.html' && !rel.includes('/')) {   // 入口のページだけ（app/ の中身は入口が組み立てる）
      // ライブ更新のスクリプトと、OBS 用 URL の本当の場所を差し込む
      const inject = `<script>window.__devFileBase = ${JSON.stringify(FILE_BASE)};</script>\n<script src="/__live.js"></script>\n`;
      const html = buf.toString('utf8').replace(/<\/body>/i, inject + '</body>');
      return send(res, 200, TYPES['.html'], html);
    }
    send(res, 200, TYPES[ext] || 'application/octet-stream', buf);
  });
});

let timer = null;
const pending = new Map();
fs.watch(ROOT, { recursive: true }, (_event, name) => {
  if (!name || IGNORE.test(name)) return;
  const rel = name.split(path.sep).join('/');
  pending.set(rel, path.extname(rel).toLowerCase() === '.css' ? 'css' : 'reload');
  clearTimeout(timer);
  timer = setTimeout(() => {
    const items = [...pending.entries()];
    pending.clear();
    // CSS だけの変更なら差し替え、それ以外が混ざれば読み直し
    const onlyCss = items.every(([, t]) => t === 'css');
    const msgs = onlyCss ? items.map(([file]) => ({ type: 'css', file })) : [{ type: 'reload' }];
    for (const m of msgs) for (const c of clients) c.write('data: ' + JSON.stringify(m) + '\n\n');
    console.log(new Date().toLocaleTimeString(), onlyCss ? 'css' : 'reload', items.map(([f]) => f).join(', '));
  }, 150);
});

// 接続が切れないよう、ときどき空行を送る
setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);

server.listen(PORT, () => console.log(`ライブプレビュー: http://localhost:${PORT}/settings.html（${ROOT}）`));
