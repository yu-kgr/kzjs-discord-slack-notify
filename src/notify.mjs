import { createDiscordClient, mayHaveNewMessages, snowflakeFromTime } from './discord.mjs';
import { buildSlackText, isNotifiable } from './format.mjs';
import { fetchRunTimes, notifyWindow } from './window.mjs';

const { DISCORD_BOT_TOKEN, DISCORD_GUILD_ID, SLACK_WEBHOOK_URL, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, CI } = process.env;
const relayNames = (process.env.RELAY_WEBHOOK_NAMES ?? '').split(',').map((name) => name.trim()).filter(Boolean);
const dryRun = process.env.DRY_RUN === '1' || !SLACK_WEBHOOK_URL;

if (!DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID) {
	console.error('DISCORD_BOT_TOKEN と DISCORD_GUILD_ID を設定してください');
	process.exit(1);
}

// GitHub Actions では実行履歴から期間を決める。手元と、手動実行で分数を指定したときは LOOKBACK_MINUTES 分さかのぼる
const lookbackMinutes = Number(process.env.LOOKBACK_MINUTES) || 0;
const range = GITHUB_RUN_ID && !lookbackMinutes
	? notifyWindow(await fetchRunTimes({ token: GITHUB_TOKEN, repository: GITHUB_REPOSITORY, runId: GITHUB_RUN_ID }))
	: (() => {
			const end = Date.now();
			return { start: end - (lookbackMinutes || 60) * 60 * 1000, end, truncated: false };
		})();
const after = snowflakeFromTime(range.start) - 1n;
const before = snowflakeFromTime(range.end);
console.log(`対象期間: ${new Date(range.start).toISOString()} 〜 ${new Date(range.end).toISOString()}${range.truncated ? '（上限で打ち切り）' : ''}`);

const discord = createDiscordClient(DISCORD_BOT_TOKEN);
const allChannels = await discord.listChannels(DISCORD_GUILD_ID);
const channels = new Map(allChannels.map((c) => [c.id, c]));

const items = [];
let unreadable = 0;
const emptyButNew = [];
const candidates = allChannels.filter((c) => mayHaveNewMessages(c, after));
console.log(`チャンネル: ${allChannels.length}件（新しい投稿がありそうなもの: ${candidates.length}件）`);
for (const channel of candidates) {
	const messages = await discord.listMessagesAfter(channel.id, after);
	if (messages === null) {
		unreadable++;
		continue;
	}
	// 最後の投稿は期間内なのに1件も返らないのは、「メッセージ履歴を読む」が許可されていないとき（Discord はエラーにしない）か、その投稿が削除されたとき
	if (messages.length === 0) emptyButNew.push(channel.id);
	for (const message of messages) {
		if (BigInt(message.id) < before && isNotifiable(message, relayNames)) items.push({ channel, message });
	}
}
items.sort((a, b) => (BigInt(a.message.id) < BigInt(b.message.id) ? -1 : 1));

// 公開リポジトリの実行ログは誰でも読めるため、投稿の内容や名前はログに出さない
console.log(`新しい投稿: ${items.length}件${unreadable ? `（読めなかったチャンネル: ${unreadable}件）` : ''}`);
if (emptyButNew.length) console.log(`::warning::履歴を読めない可能性があるチャンネルがあります（ID: ${emptyButNew.join(', ')}）。最後の投稿が削除された場合もありますが、続くときは Bot のロールに「メッセージ履歴を読む」を許可してください`);
if (items.length === 0) process.exit(0);

const text = buildSlackText({ guildId: DISCORD_GUILD_ID, items, channels, now: range.end, relayNames });
if (dryRun) {
	console.log(CI ? '（dry-run：CI では本文を表示しません）' : `（dry-run）\n${text}`);
	process.exit(0);
}

const response = await fetch(SLACK_WEBHOOK_URL, {
	method: 'POST',
	headers: { 'Content-Type': 'application/json' },
	body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
});
if (!response.ok) {
	console.error(`Slack への投稿に失敗しました: ${response.status}`);
	process.exit(1);
}
console.log('Slack に投稿しました');
