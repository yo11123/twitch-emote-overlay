// node --test A:\Claude\twitch-emote-overlay\test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const TC = require('../app/twitch-chat.js');
globalThis.TwitchChat = TC;
const CFG = require('../app/config.js');

const privmsg = (tags, text, login = 'viewer') =>
  `@${tags} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #mychan :${text}`;

test('日本語の表示名と \\s エスケープ', () => {
  const m = TC.toChatMessage(TC.parseLine(privmsg('display-name=はっぴぃ\\sそら;color=#FF0000;id=abc;emotes=', 'こんにちは', 'happysorakai')));
  assert.equal(m.displayName, 'はっぴぃ そら');
  assert.equal(m.login, 'happysorakai');
  assert.equal(m.color, '#FF0000');
  assert.equal(m.id, 'abc');
  assert.equal(m.channel, 'mychan');
  assert.deepEqual(m.emotes, []);
});

test('表示名が空ならログイン名', () => {
  const m = TC.toChatMessage(TC.parseLine(privmsg('display-name=;emotes=', 'hi', 'abc_123')));
  assert.equal(m.displayName, 'abc_123');
});

test('絵文字や日本語の後ろのスタンプ（コードポイント位置）', () => {
  // "🎹わーい chan3Hello" → 🎹 はコードポイント1つ（UTF-16 では2）
  const text = '🎹わーい chan3Hello';
  const m = TC.toChatMessage(TC.parseLine(privmsg('emotes=emotesv2_abc123:5-14', text)));
  assert.equal(m.emotes.length, 1);
  assert.equal(m.emotes[0].name, 'chan3Hello');
  assert.equal(m.emotes[0].id, 'emotesv2_abc123');
});

test('同じスタンプ3連続 → 対象は1つだけ選ばれる', () => {
  const text = 'penLight penLight penLight';
  const m = TC.toChatMessage(TC.parseLine(privmsg('emotes=999:0-7,9-16,18-25', text)));
  assert.equal(m.emotes.length, 3);
  const picked = TC.pickEmote(m.emotes, { names: new Set(['penLight']), ids: new Set(), all: false });
  assert.equal(picked.name, 'penLight');
  assert.equal(picked.start, 0);
});

test('複数種類のスタンプ：対象のものを選ぶ', () => {
  const text = 'Kappa penLight LUL';
  const m = TC.toChatMessage(TC.parseLine(privmsg('emotes=25:0-4/999:6-13/425618:15-17', text)));
  assert.deepEqual(m.emotes.map(e => e.name), ['Kappa', 'penLight', 'LUL']);
  const byName = TC.pickEmote(m.emotes, { names: new Set(['penLight']), ids: new Set(), all: false });
  assert.equal(byName.id, '999');
  const byId = TC.pickEmote(m.emotes, { names: new Set(), ids: new Set(['425618']), all: false });
  assert.equal(byId.name, 'LUL');
  const none = TC.pickEmote(m.emotes, { names: new Set(['other']), ids: new Set(), all: false });
  assert.equal(none, null);
  const all = TC.pickEmote(m.emotes, { names: new Set(), ids: new Set(), all: true });
  assert.equal(all.name, 'Kappa');
});

test('/me（ACTION）でも位置が合う', () => {
  const m = TC.toChatMessage(TC.parseLine(privmsg('emotes=999:5-12', '\u0001ACTION ふりふり penLight\u0001')));
  assert.equal(m.isAction, true);
  assert.equal(m.text, 'ふりふり penLight');
  assert.equal(m.emotes[0].name, 'penLight');
});

test('返信メッセージで位置が "@名前 " を含まない場合も拾える', () => {
  // 位置が "@someone " を除いた本文基準になっているケース
  const m = TC.toChatMessage(TC.parseLine(privmsg('reply-parent-user-login=someone;emotes=999:0-7', '@someone penLight')));
  assert.equal(m.emotes.length, 1);
  assert.equal(m.emotes[0].name, 'penLight');
  // 位置が "@someone " を含む本文基準のケース
  const m2 = TC.toChatMessage(TC.parseLine(privmsg('reply-parent-user-login=someone;emotes=999:9-16', '@someone penLight')));
  assert.equal(m2.emotes[0].name, 'penLight');
});

test('CLEARMSG / CLEARCHAT / PING / ROOMSTATE の解析', () => {
  const cm = TC.parseLine('@login=foo;target-msg-id=xyz :tmi.twitch.tv CLEARMSG #mychan :penLight');
  assert.equal(cm.command, 'CLEARMSG');
  assert.equal(cm.tags['target-msg-id'], 'xyz');
  const cc = TC.parseLine('@ban-duration=600;target-user-id=1 :tmi.twitch.tv CLEARCHAT #mychan :foo');
  assert.equal(cc.command, 'CLEARCHAT');
  assert.equal(cc.trailing, 'foo');
  const ping = TC.parseLine('PING :tmi.twitch.tv');
  assert.equal(ping.command, 'PING');
  assert.equal(ping.trailing, 'tmi.twitch.tv');
  const rs = TC.parseLine('@emote-only=0;room-id=1 :tmi.twitch.tv ROOMSTATE #mychan');
  assert.equal(rs.command, 'ROOMSTATE');
  assert.deepEqual(rs.params, ['#mychan']);
});

test('チャンネル名の正規化', () => {
  assert.equal(TC.normalizeChannel('https://www.twitch.tv/Some_Streamer'), 'some_streamer');
  assert.equal(TC.normalizeChannel('#Foo'), 'foo');
  assert.equal(TC.normalizeChannel('  @bar_1 '), 'bar_1');
  assert.equal(TC.normalizeChannel('twitch.tv/popout/baz/chat'), 'baz');
});

test('スタンプ画像の URL', () => {
  assert.equal(TC.emoteUrl('emotesv2_abc', 'animated'), 'https://static-cdn.jtvnw.net/emoticons/v2/emotesv2_abc/animated/dark/3.0');
});

test('設定 ⇔ URL の往復', () => {
  const cfg = {
    ...CFG.parseConfig(''),
    channel: 'mychan',
    emotes: [{ name: 'penLight', id: 'emotesv2_abc' }, { name: 'clap', id: '' }],
    max: 3, sec: 12.5, size: 160, shrink: 0.75, x: 70, y: 0, color: false, sway: true,
    font: 'custom', fontname: 'あんずもじ 2020', crayon: false, plate: 'pill',
    ignore: ['nightbot', 'mybot'],
  };
  const q = CFG.buildQuery(cfg);
  assert.match(q, /emotes=penLight:emotesv2_abc,clap/);
  const back = CFG.parseConfig(q);
  assert.equal(back.channel, 'mychan');
  assert.deepEqual(back.emotes, cfg.emotes);
  assert.equal(back.max, 3);
  assert.equal(back.sec, 12.5);
  assert.equal(back.size, 160);
  assert.equal(back.shrink, 0.75);
  assert.equal(back.x, 70);
  assert.equal(back.y, 0);
  assert.equal(back.color, false);
  assert.equal(back.sway, true);
  assert.deepEqual(back.ignore, ['nightbot', 'mybot']);
  assert.equal(back.font, 'custom');
  assert.equal(back.fontname, 'あんずもじ 2020');
  assert.equal(back.crayon, false);
  assert.equal(back.plate, 'pill');
  // 名前の見た目の既定値（よもぎ・かすれあり・透明）
  const def = CFG.parseConfig('');
  assert.equal(def.font, 'yomogi');
  assert.equal(def.crayon, true);
  assert.equal(def.plate, 'clear');
  // おかしな値は既定値に戻す
  const bad = CFG.parseConfig('?font=<x>&plate=zzz&fontname=a"b');
  assert.equal(bad.font, 'yomogi');
  assert.equal(bad.plate, 'clear');
  assert.equal(bad.fontname, 'ab');
  // 既定値は URL に入れない
  const d = CFG.buildQuery({ ...CFG.parseConfig(''), channel: 'a', emotes: [{ name: 'x', id: '' }] });
  assert.equal(d, '?channel=a&emotes=x');
});

test('同じ人の間隔：前に出てから指定の秒数がたつまで待つ', () => {
  const c = new TC.Cooldown();
  assert.equal(c.remaining('a', 10, 1000), 0);        // まだ出ていない人は待たない
  c.mark('a', 1000);
  assert.equal(c.remaining('a', 10, 1000), 10000);
  assert.equal(c.remaining('a', 10, 10999), 1);
  assert.equal(c.remaining('a', 10, 11000), 0);       // ちょうど 10 秒で出せる
  assert.equal(c.remaining('b', 10, 2000), 0);        // ほかの人には影響しない
  assert.equal(c.remaining('a', 0, 1001), 0);         // 間隔なしなら、いつでも出せる
  c.forget('a');
  assert.equal(c.remaining('a', 10, 1001), 0);
  // 古い人は忘れて、たまり続けない
  for (let i = 0; i < 50; i++) c.mark('u' + i, 1000);
  c.mark('new', 1000 + 600001);
  assert.equal(c.last.size, 1);
});

test('間隔の設定 ⇔ URL', () => {
  assert.equal(CFG.parseConfig('').cool, 0);
  assert.ok(!CFG.buildQuery(CFG.parseConfig('?channel=a')).includes('cool'));
  assert.equal(CFG.parseConfig(CFG.buildQuery(CFG.parseConfig('?channel=a&cool=25'))).cool, 25);
  assert.equal(CFG.parseConfig('?cool=-5').cool, 0);
  assert.equal(CFG.parseConfig('?cool=9999').cool, 600);
});

test('Client: 接続手順・PING 応答・ROOMSTATE で接続済み・メッセージ受信', async () => {
  const sent = [];
  let sock;
  class FakeWS {
    constructor(url) { this.url = url; sock = this; }
    send(s) { sent.push(s); }
    close() { this.onclose && this.onclose(); }
  }
  const states = [];
  const msgs = [];
  const c = new TC.Client({
    channel: 'MyChan', WebSocketImpl: FakeWS,
    onStatus: s => states.push(s), onMessage: m => msgs.push(m),
  });
  c.connect();
  assert.equal(sock.url, 'wss://irc-ws.chat.twitch.tv:443');
  sock.onopen();
  assert.equal(sent[0], 'CAP REQ :twitch.tv/tags twitch.tv/commands');
  assert.match(sent[2], /^NICK justinfan\d+$/);
  assert.equal(sent[3], 'JOIN #mychan');
  sock.onmessage({ data: 'PING :tmi.twitch.tv\r\n@room-id=1 :tmi.twitch.tv ROOMSTATE #mychan\r\n' + privmsg('display-name=A;emotes=999:0-7;id=m1', 'penLight') + '\r\n' });
  assert.equal(sent[4], 'PONG :tmi.twitch.tv');
  assert.deepEqual(states, ['connecting', 'connected']);
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].emotes[0].name, 'penLight');
  c.disconnect();
  assert.equal(states.at(-1), 'idle');
});
