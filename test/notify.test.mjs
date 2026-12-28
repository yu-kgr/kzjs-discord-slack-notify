import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDiscordClient, mayHaveNewMessages, snowflakeFromTime, timeFromSnowflake } from '../src/discord.mjs';
import { buildSlackText, excerpt, isNotifiable } from '../src/format.mjs';
import { MAX_LOOKBACK_MS, notifyWindow } from '../src/window.mjs';

const GUILD = '769485511826997258';
const T0 = Date.parse('2026-12-28T00:00:00Z');
const MIN = 60 * 1000;

test('期間は前回成功した実行の開始から今回の開始まで。失敗した実行は期間を進めない', () => {
	// 00:00 成功 → 00:10 失敗（履歴に出ない）→ 00:20 実行
	const range = notifyWindow({ currentStartedAt: T0 + 20 * MIN, previousStartedAts: [T0, T0 - 10 * MIN] });
	assert.deepEqual(range, { start: T0, end: T0 + 20 * MIN, truncated: false });
});

test('初回は15分前から、長く止まっていた場合は上限までさかのぼる', () => {
	assert.equal(notifyWindow({ currentStartedAt: T0, previousStartedAts: [] }).start, T0 - 15 * MIN);
	const range = notifyWindow({ currentStartedAt: T0, previousStartedAts: [T0 - 30 * 24 * 60 * MIN] });
	assert.equal(range.start, T0 - MAX_LOOKBACK_MS);
	assert.equal(range.truncated, true);
});

test('Snowflake の境界で、期間の端の投稿が前後の実行で重複も欠落もしない', () => {
	const atBoundary = String(snowflakeFromTime(T0) + 5n);
	assert.equal(timeFromSnowflake(atBoundary), T0);
	// 前の実行は [.., T0) なので含まない。次の実行は after = snowflake(T0) - 1 なので含む
	assert.equal(BigInt(atBoundary) < snowflakeFromTime(T0), false);
	assert.equal(BigInt(atBoundary) > snowflakeFromTime(T0) - 1n, true);
});

test('最後の投稿が期間より前のチャンネルと、カテゴリは読まない', () => {
	const after = snowflakeFromTime(T0);
	assert.equal(mayHaveNewMessages({ type: 0, last_message_id: String(after + 1n) }, after), true);
	assert.equal(mayHaveNewMessages({ type: 0, last_message_id: String(after - 1n) }, after), false);
	assert.equal(mayHaveNewMessages({ type: 0, last_message_id: null }, after), false);
	assert.equal(mayHaveNewMessages({ type: 4, last_message_id: String(after + 1n) }, after), false);
});

test('Bot・Webhook の自動投稿とシステムメッセージは通知しない。参加は通知する', () => {
	assert.equal(isNotifiable({ type: 0, author: { bot: true } }), false);
	assert.equal(isNotifiable({ type: 0, author: {}, webhook_id: '1' }), false);
	assert.equal(isNotifiable({ type: 6, author: {} }), false);
	assert.equal(isNotifiable({ type: 7, author: {} }), true);
	assert.equal(isNotifiable({ type: 19, author: {} }), true);
});

test('本文はメンション・チャンネル・絵文字を読める形にし、改行を残して3行・140字までにする', () => {
	const channels = new Map([['10', { id: '10', name: '雑談' }]]);
	const message = {
		content: '<@1> さん <#10> で\n\n話しましょう  <:kzjs:99> <@&5>',
		mentions: [{ id: '1', username: 'u', global_name: 'ミナカワ' }],
		attachments: [{}],
	};
	assert.deepEqual(excerpt(message, channels), ['@ミナカワ さん #雑談 で', '話しましょう :kzjs: @ロール（添付 1件）']);
	assert.deepEqual(excerpt({ content: '1\n2\n3\n4' }, channels), ['1', '2', '3…']);
	assert.deepEqual(excerpt({ content: 'あ'.repeat(150) }, channels), [`${'あ'.repeat(140)}…`]);
	assert.deepEqual(excerpt({ content: '', attachments: [{}, {}] }, channels), ['（添付 2件）']);
});

test('Slack の本文はチャンネルごとにまとめ、1行目にチャンネル別の件数を入れる', () => {
	const channels = new Map([
		['10', { id: '10', name: '雑談', type: 0 }],
		['20', { id: '20', name: 'LTの相談', type: 11, parent_id: '10' }],
		['30', { id: '30', name: '玄関', type: 0 }],
	]);
	const now = Date.parse('2026-12-28T08:00:00Z'); // 17:00 JST
	const at = (iso) => ({ timestamp: iso });
	const text = buildSlackText({
		guildId: GUILD,
		channels,
		now,
		items: [
			{ channel: channels.get('20'), message: { id: '200', type: 0, content: 'a < b & c\n次の行', author: { username: 'taro' }, ...at('2026-12-28T07:52:00Z') } },
			{ channel: channels.get('20'), message: { id: '201', type: 0, content: 'test2', author: { username: 'taro' }, ...at('2026-12-28T07:55:00Z') } },
			{ channel: channels.get('30'), message: { id: '300', type: 7, author: { global_name: '花子' }, ...at('2026-12-27T14:59:00Z') } },
		],
	});
	assert.equal(
		text,
		[
			'Discord に新しい投稿 3件（#雑談 › LTの相談 2件・#玄関 1件）',
			'',
			'*#雑談 › LTの相談*',
			`> *taro*　16:52（<https://discord.com/channels/${GUILD}/20/200|URL>）`,
			'> a &lt; b &amp; c',
			'> 次の行',
			`> *taro*　16:55（<https://discord.com/channels/${GUILD}/20/201|URL>）`,
			'> test2',
			'',
			'*#玄関*',
			`> 花子さんがサーバーに参加しました　12/27 23:59（<https://discord.com/channels/${GUILD}/30/300|URL>）`,
		].join('\n'),
	);
});

test('投稿の取得は100件ごとにたどり、古い順に返す。読めないチャンネルは null', async () => {
	const ids = Array.from({ length: 150 }, (_, i) => String(1000 + i));
	const calls = [];
	const fetchImpl = async (url) => {
		calls.push(url);
		if (url.includes('/channels/403/')) return new Response('', { status: 403 });
		const after = BigInt(new URL(url).searchParams.get('after'));
		const page = ids.filter((id) => BigInt(id) > after).slice(0, 100).reverse();
		return Response.json(page.map((id) => ({ id })));
	};
	const client = createDiscordClient('token', fetchImpl);
	const messages = await client.listMessagesAfter('1', 999n);
	assert.deepEqual(
		messages.map((m) => m.id),
		ids,
	);
	assert.equal(calls.length, 2);
	assert.equal(await client.listMessagesAfter('403', 0n), null);
});

test('サーバーのチャンネル一覧を読めないときは、0件で終わらせず失敗にする', async () => {
	const client = createDiscordClient('token', async () => new Response('', { status: 403 }));
	await assert.rejects(client.listChannels('1'), /Bot がサーバーに追加されているか/);
});

test('指定した名前の Webhook の投稿だけは転送し、Discord の書式を Slack に合わせて長めに載せる', () => {
	const relay = ['Kanazawa.js 自動通知'];
	const report = { id: '400', type: 0, webhook_id: '9', author: { bot: true, username: 'Kanazawa.js 自動通知' }, timestamp: '2026-12-29T00:00:00Z' };
	assert.equal(isNotifiable(report, relay), true);
	assert.equal(isNotifiable({ ...report, author: { bot: true, username: 'GitHub' } }, relay), false);
	assert.equal(isNotifiable(report), false);

	const channels = new Map([['40', { id: '40', name: '通知', type: 0 }]]);
	const content = ['📊 申込状況', '', '**Kanazawa.js #39**（1月23日(土)・あと25日）', '👥 参加 12人', '<https://kanazawajs.connpass.com/event/416660/>'].join('\n');
	const text = buildSlackText({ guildId: GUILD, channels, now: Date.parse('2026-12-29T00:00:00Z'), relayNames: relay, items: [{ channel: channels.get('40'), message: { ...report, content } }] });
	assert.deepEqual(text.split('\n').slice(3), [
		`> *Kanazawa.js 自動通知*　9:00（<https://discord.com/channels/${GUILD}/40/400|URL>）`,
		'> 📊 申込状況',
		'> *Kanazawa.js #39*（1月23日(土)・あと25日）',
		'> 👥 参加 12人',
		'> https://kanazawajs.connpass.com/event/416660/',
	]);
});
