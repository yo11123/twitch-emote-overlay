// node --test test\channel-info.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CI = require('../app/channel-info.js');

test('オリジナルスタンプの一覧をそろえる（フォロワー・Tier・ビッツ・動くかどうか）', () => {
  const json = {
    subProducts: [
      { tier: '1000', emotes: [
        { id: 'e1', code: 'chanHi', type: 'SUBSCRIPTIONS', assetType: 'ANIMATED' },
        { id: 'e2', code: 'chanLove', type: 'SUBSCRIPTIONS', assetType: 'STATIC' },
      ] },
      { tier: '2000', emotes: [] },
      { tier: '3000', emotes: [{ id: 'e3', code: 'chanKing', type: 'SUBSCRIPTIONS', assetType: 'STATIC' }] },
    ],
    bitEmotes: [{ id: 'e4', code: 'chanBits', bitCost: 1000 }],
    localEmotes: [{ id: 'set', emotes: [
      { id: 'e5', code: 'chanFollow', type: 'FOLLOWER', assetType: 'ANIMATED' },
      { id: 'e1', code: 'chanHi', type: 'FOLLOWER', assetType: 'ANIMATED' }, // 重複は1つに
    ] }],
  };
  const list = CI.normalizeChannelEmotes(json);
  assert.deepEqual(list.map(e => [e.name, e.group, e.animated]), [
    ['chanFollow', 'follower', true],
    ['chanHi', 'follower', true],
    ['chanLove', 'tier1', false],
    ['chanKing', 'tier3', false],
    ['chanBits', 'bits', false],
  ]);
  assert.equal(list.find(e => e.id === 'e4').bitCost, 1000);
  assert.deepEqual(CI.normalizeChannelEmotes(null), []);
  assert.deepEqual(CI.normalizeChannelEmotes({ subProducts: [], bitEmotes: [], localEmotes: [] }), []);
});

const line = (login, ts, emotesTag, text) =>
  `@display-name=${login};emotes=${emotesTag};historical=1;tmi-sent-ts=${ts};id=${login}${ts} :${login}!${login}@${login}.tmi.twitch.tv PRIVMSG #chan :${text}`;

test('過去のコメントを集計する（人数・回数・メッセージ数・期間）', () => {
  const lines = [
    line('a', 1000, 'e1:0-5,7-12', 'chanHi chanHi'),           // a が同じスタンプを2回
    line('b', 2000, 'e1:0-5/e2:7-14', 'chanHi chanLove'),
    line('a', 3000, 'e2:0-7', 'chanLove'),
    line('c', 4000, '', 'こんにちは'),                          // スタンプなし
    line('c', 5000, '25:0-4', 'Kappa'),
    '@room-id=1;tmi-sent-ts=6000 :tmi.twitch.tv CLEARCHAT #chan :x',  // PRIVMSG 以外は数えない
  ];
  const r = CI.analyzeLines(lines);
  assert.equal(r.messages, 5);
  assert.equal(r.from, 1000);
  assert.equal(r.to, 5000);
  const hi = r.stats.get('e1');
  assert.equal(hi.name, 'chanHi');
  assert.equal(hi.uses, 3);
  assert.equal(hi.messages, 2);
  assert.equal(hi.users.size, 2);
  const love = r.stats.get('e2');
  assert.equal(love.users.size, 2);
  assert.equal(love.last, 3000);
  // 使った人が多い順 → 使われた回数 → 新しい順
  assert.deepEqual(CI.rank(r.stats).map(s => s.name), ['chanHi', 'chanLove', 'Kappa']);
});

test('ライブのメッセージも同じ集計に足せる', () => {
  const r = CI.analyzeLines([line('a', 1000, 'e1:0-5', 'chanHi')]);
  CI.addMessage(r.stats, { login: 'z', emotes: [{ id: 'e1', name: 'chanHi' }, { id: 'e9', name: 'newOne' }] }, 9000);
  assert.equal(r.stats.get('e1').users.size, 2);
  assert.equal(r.stats.get('e9').last, 9000);
});
