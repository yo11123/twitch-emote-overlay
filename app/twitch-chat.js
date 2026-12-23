/*
 * twitch-chat.js
 * Twitch のチャットを匿名・読み取り専用で受信する小さなクライアント。
 *   - 接続先: wss://irc-ws.chat.twitch.tv:443（IRC over WebSocket）
 *   - ログイン不要（justinfanXXXXX で入る。チャットへの書き込みはできない）
 * ブラウザでは window.TwitchChat、Node では module.exports で使える。
 */
(function (root) {
  'use strict';

  var IRC_URL = 'wss://irc-ws.chat.twitch.tv:443';


  function unescapeTag(v) {
    if (!v) return '';
    return v.replace(/\\(.)?/g, function (_m, c) {
      switch (c) {
        case ':': return ';';
        case 's': return ' ';
        case '\\': return '\\';
        case 'r': return '\r';
        case 'n': return '\n';
        case undefined: return '';
        default: return c;
      }
    });
  }

  function parseLine(line) {
    var msg = { raw: line, tags: {}, prefix: '', command: '', params: [], trailing: null };
    var rest = line;
    if (rest.charAt(0) === '@') {
      var sp = rest.indexOf(' ');
      if (sp < 0) return msg;
      var tagStr = rest.slice(1, sp);
      rest = rest.slice(sp + 1);
      tagStr.split(';').forEach(function (kv) {
        var eq = kv.indexOf('=');
        if (eq < 0) msg.tags[kv] = '';
        else msg.tags[kv.slice(0, eq)] = unescapeTag(kv.slice(eq + 1));
      });
    }
    if (rest.charAt(0) === ':') {
      var sp2 = rest.indexOf(' ');
      if (sp2 < 0) { msg.prefix = rest.slice(1); return msg; }
      msg.prefix = rest.slice(1, sp2);
      rest = rest.slice(sp2 + 1);
    }
    var head = rest;
    var ti = rest.indexOf(' :');
    if (ti >= 0) {
      head = rest.slice(0, ti);
      msg.trailing = rest.slice(ti + 2);
    } else if (rest.charAt(0) === ':') {
      head = '';
      msg.trailing = rest.slice(1);
    }
    var parts = head.split(' ').filter(Boolean);
    msg.command = parts.shift() || '';
    msg.params = parts;
    return msg;
  }

  // emotes タグ（例 "25:0-4,12-16/emotesv2_abc:6-10"）を本文と突き合わせて
  // [{ id, name, start, end }] にする。位置はコードポイント単位。
  function emotesFromTag(tag, text) {
    if (!tag) return [];
    var chars = Array.from(text);
    var out = [];
    tag.split('/').forEach(function (group) {
      var ci = group.indexOf(':');
      if (ci <= 0) return;
      var id = group.slice(0, ci);
      group.slice(ci + 1).split(',').forEach(function (range) {
        var se = range.split('-');
        var s = parseInt(se[0], 10), e = parseInt(se[1], 10);
        if (!isFinite(s) || !isFinite(e) || e < s) return;
        // 前後が空白（または文頭・文末）なら、単語として切り出せている
        var bounded = (s === 0 || /\s/.test(chars[s - 1])) &&
          (e + 1 >= chars.length || /\s/.test(chars[e + 1]));
        out.push({ id: id, name: chars.slice(s, e + 1).join(''), start: s, end: e, bounded: bounded });
      });
    });
    out.sort(function (a, b) { return a.start - b.start; });
    return out;
  }

  // 切り出した名前がスタンプ名として妥当か
  // （空白なし・@で始まらない・単語として切り出せている・同じIDは同じ名前）
  function nameOk(em) {
    return !!em.name && !/\s/.test(em.name) && em.name.charAt(0) !== '@';
  }
  function emotesLookValid(list) {
    if (!list.length) return false;
    var byId = {};
    for (var i = 0; i < list.length; i++) {
      var em = list[i];
      if (!nameOk(em) || !em.bounded) return false;
      if (byId[em.id] !== undefined && byId[em.id] !== em.name) return false;
      byId[em.id] = em.name;
    }
    return true;
  }

  // 本文と emotes タグからスタンプ一覧を得る。返信メッセージで先頭の "@名前 " の
  // 扱いがずれていても拾えるよう、両方の候補を試す。
  function parseEmotes(tag, text) {
    if (!tag) return [];
    var first = emotesFromTag(tag, text);
    if (emotesLookValid(first)) return first;
    if (text.charAt(0) === '@') {
      var sp = text.indexOf(' ');
      if (sp > 0) {
        var alt = emotesFromTag(tag, text.slice(sp + 1));
        if (emotesLookValid(alt)) return alt;
      }
    }
    return first.filter(nameOk);
  }

  // PRIVMSG を扱いやすい形にする
  function toChatMessage(msg) {
    var text = msg.trailing || '';
    var isAction = false;
    var m = /^\u0001ACTION (.*)\u0001$/.exec(text);
    if (m) { text = m[1]; isAction = true; }
    var login = (msg.tags.login || msg.prefix.split('!')[0] || '').toLowerCase();
    return {
      type: 'message',
      id: msg.tags.id || '',
      channel: (msg.params[0] || '').replace(/^#/, ''),
      login: login,
      userId: msg.tags['user-id'] || '',
      displayName: (msg.tags['display-name'] || '').trim() || login,
      color: msg.tags.color || '',
      text: text,
      isAction: isAction,
      emotes: parseEmotes(msg.tags.emotes, text),
      tags: msg.tags
    };
  }

  // 対象スタンプを1つ選ぶ（メッセージに何個あっても1つ）
  //   targets: { names: Set, ids: Set, all: boolean }
  function pickEmote(emotes, targets) {
    for (var i = 0; i < emotes.length; i++) {
      var em = emotes[i];
      if (targets.all || targets.ids.has(em.id) || targets.names.has(em.name)) return em;
    }
    return null;
  }

  // 同じ人が続けて送ったときの間隔。前に出てから sec 秒たつまでは出さない
  function Cooldown() { this.last = new Map(); }
  // あと何ミリ秒待つか（0 なら出してよい）
  Cooldown.prototype.remaining = function (key, sec, now) {
    if (!(sec > 0) || !this.last.has(key)) return 0;
    return Math.max(0, this.last.get(key) + sec * 1000 - now);
  };
  Cooldown.prototype.mark = function (key, now) {
    this.last.delete(key);
    this.last.set(key, now);
    // 長い配信でたまり続けないよう、古い人（設定できる最長の 10 分より前）から忘れる
    var it = this.last.entries(), e = it.next();
    while (!e.done && now - e.value[1] > 600000) { this.last.delete(e.value[0]); e = it.next(); }
  };
  Cooldown.prototype.forget = function (key) { this.last.delete(key); };
  Cooldown.prototype.clear = function () { this.last.clear(); };

  function emoteUrl(id, kind, scale) {
    return 'https://static-cdn.jtvnw.net/emoticons/v2/' + encodeURIComponent(id) + '/' +
      (kind || 'default') + '/dark/' + (scale || '3.0');
  }

  // "https://www.twitch.tv/Foo_Bar" / "#foo" / "@foo" → "foo_bar"
  function normalizeChannel(s) {
    s = String(s || '').trim();
    var m = /twitch\.tv\/(?:popout\/)?([A-Za-z0-9_]+)/i.exec(s);
    if (m) s = m[1];
    return s.replace(/^[#@]+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '');
  }

  /* ---------- 接続 ---------- */

  // opts: { channel, onMessage, onClearChat, onClearMsg, onStatus, WebSocketImpl }
  // onStatus(state, detail): state = 'idle' | 'connecting' | 'connected' | 'not-found' | 'reconnecting'
  function Client(opts) {
    this.opts = opts || {};
    this.channel = normalizeChannel(this.opts.channel);
    this.ws = null;
    this.state = 'idle';
    this.retry = 0;
    this.retryTimer = null;
    this.joinTimer = null;
    this.watchdog = null;
    this.lastRx = 0;
    this.stopped = true;
  }

  Client.prototype._status = function (state, detail) {
    this.state = state;
    if (this.opts.onStatus) this.opts.onStatus(state, detail || '');
  };

  Client.prototype.connect = function () {
    this.stopped = false;
    this._clearTimers();
    if (!this.channel) { this._status('idle'); return; }
    var WS = this.opts.WebSocketImpl || root.WebSocket;
    var self = this;
    var ws;
    try {
      ws = new WS(IRC_URL);
    } catch (e) {
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.lastRx = Date.now();
    this._status(this.retry ? 'reconnecting' : 'connecting');

    // 15 秒たっても開かなければ、あきらめて再接続
    this.openTimer = setTimeout(function () {
      if (self.ws === ws && ws.readyState !== 1) {
        try { ws.close(); } catch (e) { /* noop */ }
        if (self.ws === ws) { self.ws = null; self._scheduleReconnect(); }
      }
    }, 15000);

    ws.onopen = function () {
      if (self.ws !== ws) return;
      clearTimeout(self.openTimer);
      var nick = 'justinfan' + (10000 + Math.floor(Math.random() * 89999));
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands');
      ws.send('PASS SCHMOOPIIE');
      ws.send('NICK ' + nick);
      ws.send('JOIN #' + self.channel);
      self.lastRx = Date.now();
      // ROOMSTATE が来なければ、チャンネル名が違う可能性が高い
      self.joinTimer = setTimeout(function () {
        if (self.ws === ws && self.state !== 'connected') self._status('not-found');
      }, 7000);
    };
    ws.onmessage = function (ev) {
      if (self.ws !== ws) return;
      self.lastRx = Date.now();
      String(ev.data).split('\r\n').forEach(function (line) {
        if (line) self._handle(parseLine(line), ws);
      });
    };
    ws.onclose = function () {
      if (self.ws !== ws) return;
      self.ws = null;
      if (!self.stopped) self._scheduleReconnect();
    };
    ws.onerror = function () { /* onclose が続けて来るので、そちらで再接続 */ };

    // 6 分以上なにも届かなければ切れているとみなす（Twitch は約5分ごとに PING を送る）
    this.watchdog = setInterval(function () {
      if (self.ws === ws && Date.now() - self.lastRx > 6 * 60 * 1000) {
        try { ws.close(); } catch (e) { /* noop */ }
      }
    }, 30000);
  };

  Client.prototype._handle = function (msg, ws) {
    var o = this.opts;
    switch (msg.command) {
      case 'PING':
        ws.send('PONG :' + (msg.trailing || 'tmi.twitch.tv'));
        break;
      case 'RECONNECT':
        try { ws.close(); } catch (e) { /* noop */ }
        break;
      case 'ROOMSTATE':
        if (this.state !== 'connected') {
          this.retry = 0;
          this._status('connected', this.channel);
        }
        break;
      case 'PRIVMSG':
        if (o.onMessage) o.onMessage(toChatMessage(msg));
        break;
      case 'CLEARCHAT':
        // trailing があればその人のタイムアウト/BAN、無ければ全消去
        if (o.onClearChat) o.onClearChat({ login: (msg.trailing || '').toLowerCase(), userId: msg.tags['target-user-id'] || '' });
        break;
      case 'CLEARMSG':
        if (o.onClearMsg) o.onClearMsg({ login: (msg.tags.login || '').toLowerCase(), msgId: msg.tags['target-msg-id'] || '' });
        break;
      default:
        break;
    }
  };

  Client.prototype._scheduleReconnect = function () {
    var self = this;
    this._clearTimers();
    var delay = Math.min(30000, 1000 * Math.pow(2, this.retry));
    this.retry++;
    this._status('reconnecting', String(Math.round(delay / 1000)));
    this.retryTimer = setTimeout(function () { self.connect(); }, delay);
  };

  Client.prototype._clearTimers = function () {
    clearTimeout(this.retryTimer);
    clearTimeout(this.joinTimer);
    clearTimeout(this.openTimer);
    clearInterval(this.watchdog);
    this.retryTimer = this.joinTimer = this.openTimer = this.watchdog = null;
  };

  Client.prototype.disconnect = function () {
    this.stopped = true;
    this._clearTimers();
    var ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(); } catch (e) { /* noop */ } }
    this.retry = 0;
    this._status('idle');
  };

  Client.prototype.setChannel = function (channel) {
    var ch = normalizeChannel(channel);
    if (ch === this.channel && this.ws) return;
    this.channel = ch;
    this.disconnect();
    if (ch) this.connect();
  };

  var api = {
    IRC_URL: IRC_URL,
    unescapeTag: unescapeTag,
    parseLine: parseLine,
    parseEmotes: parseEmotes,
    toChatMessage: toChatMessage,
    pickEmote: pickEmote,
    Cooldown: Cooldown,
    emoteUrl: emoteUrl,
    normalizeChannel: normalizeChannel,
    Client: Client
  };

  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TwitchChat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
