/*
 * channel-info.js — チャンネルのスタンプを調べる（設定画面用）
 *   ・過去のコメント: recent-messages.robotty.de（Chatterino などが使う公開サービス。直近 800 件まで）
 *   ・オリジナルスタンプ: api.ivr.fi（サブスク・フォロワー・ビッツのスタンプ一覧を返す公開 API）
 * どちらもログイン不要で、送るのはチャンネル名だけ。
 * ブラウザでは window.ChannelInfo、Node では module.exports（テスト用）。
 */
(function (root) {
  'use strict';

  var TC = root.TwitchChat || (typeof require === 'function' ? require('./twitch-chat.js') : null);
  var RECENT_URL = 'https://recent-messages.robotty.de/api/v2/recent-messages/';
  var EMOTES_URL = 'https://api.ivr.fi/v2/twitch/emotes/channel/';
  var TIMEOUT = 12000;

  var GROUPS = [
    { key: 'follower', label: 'フォロワー' },
    { key: 'tier1', label: 'サブスク Tier 1' },
    { key: 'tier2', label: 'サブスク Tier 2' },
    { key: 'tier3', label: 'サブスク Tier 3' },
    { key: 'bits', label: 'ビッツ' },
    { key: 'other', label: 'そのほか' }
  ];

  /* ---------- オリジナルスタンプ ---------- */

  // api.ivr.fi の返り値を [{ id, name, group, animated, bitCost }] にそろえる
  function normalizeChannelEmotes(json) {
    var out = [];
    var seen = {};
    function push(e, group) {
      if (!e || !e.id || !e.code || seen[e.id]) return;
      seen[e.id] = true;
      out.push({
        id: e.id,
        name: e.code,
        group: group,
        animated: e.assetType === 'ANIMATED',
        bitCost: e.bitCost || 0
      });
    }
    ((json && json.localEmotes) || []).forEach(function (set) {
      (set.emotes || []).forEach(function (e) { push(e, e.type === 'FOLLOWER' ? 'follower' : 'other'); });
    });
    ((json && json.subProducts) || []).forEach(function (p) {
      var g = p.tier === '3000' ? 'tier3' : p.tier === '2000' ? 'tier2' : 'tier1';
      (p.emotes || []).forEach(function (e) { push(e, g); });
    });
    ((json && json.bitEmotes) || []).forEach(function (e) { push(e, 'bits'); });
    return out;
  }

  /* ---------- 過去のコメントの集計 ---------- */

  function newStat(id, name) {
    return { id: id, name: name, uses: 0, messages: 0, users: new Set(), last: 0 };
  }

  // チャットのメッセージ1件ぶんを集計に足す
  function addMessage(stats, msg, ts) {
    var inThis = {};
    msg.emotes.forEach(function (e) {
      var s = stats.get(e.id);
      if (!s) { s = newStat(e.id, e.name); stats.set(e.id, s); }
      s.uses++;
      if (!inThis[e.id]) { s.messages++; inThis[e.id] = true; }
      if (msg.login) s.users.add(msg.login);
      if (ts > s.last) s.last = ts;
    });
  }

  // IRC の行の配列 → { messages, from, to, stats: Map(id → 集計) }
  function analyzeLines(lines, stats) {
    stats = stats || new Map();
    var count = 0, from = 0, to = 0;
    (lines || []).forEach(function (line) {
      var m = TC.parseLine(line);
      if (m.command !== 'PRIVMSG') return;
      count++;
      var ts = parseInt(m.tags['tmi-sent-ts'], 10) || 0;
      if (ts && (!from || ts < from)) from = ts;
      if (ts > to) to = ts;
      addMessage(stats, TC.toChatMessage(m), ts);
    });
    return { messages: count, from: from, to: to, stats: stats };
  }

  // 使った人が多い順 → 使われた回数 → 新しい順
  function rank(stats) {
    return Array.from(stats.values()).sort(function (a, b) {
      return (b.users.size - a.users.size) || (b.uses - a.uses) || (b.last - a.last);
    });
  }

  /* ---------- 読み込み ---------- */

  function fetchJson(url) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctrl) ctrl.abort(); }, TIMEOUT);
    return fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (json) {
        clearTimeout(t);
        return { status: r.status, json: json };
      });
    }, function (e) { clearTimeout(t); throw e; });
  }

  // → { emotes: [...], notFound: bool }（通信できないときは reject）
  function loadChannelEmotes(login) {
    return fetchJson(EMOTES_URL + encodeURIComponent(login)).then(function (r) {
      if (r.status === 404) return { emotes: [], notFound: true };
      if (r.status !== 200 || !r.json) throw new Error('HTTP ' + r.status);
      return { emotes: normalizeChannelEmotes(r.json), notFound: false };
    });
  }

  // → { lines: [...], errorCode: '' | 'channel_not_joined' | ... }
  function loadRecentMessages(login) {
    return fetchJson(RECENT_URL + encodeURIComponent(login) + '?limit=800').then(function (r) {
      var j = r.json || {};
      if (r.status !== 200 && !j.error_code) throw new Error('HTTP ' + r.status);
      return { lines: j.messages || [], errorCode: j.error_code || '' };
    });
  }

  var api = {
    GROUPS: GROUPS,
    normalizeChannelEmotes: normalizeChannelEmotes,
    analyzeLines: analyzeLines,
    addMessage: addMessage,
    rank: rank,
    loadChannelEmotes: loadChannelEmotes,
    loadRecentMessages: loadRecentMessages
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ChannelInfo = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
