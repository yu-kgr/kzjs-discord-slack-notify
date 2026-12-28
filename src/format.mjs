import { MESSAGE_TYPES, timeFromSnowflake } from './discord.mjs';

const EXCERPT_LENGTH = 140;
const EXCERPT_LINES = 3;
// 転送する自動投稿（申込状況・リマインドなど）は、要約せずに読めるよう長めに載せる
const RELAY_LENGTH = 800;
const RELAY_LINES = 15;
const MAX_ITEMS = 20;

/**
 * 転送する Webhook の投稿か（名前で判定する）。
 * @param {any} message
 * @param {string[]} relayNames
 */
export function isRelayed(message, relayNames) {
	return Boolean(message.webhook_id) && relayNames.includes(message.author?.username);
}

/**
 * Slack への通知に含める投稿かを判定する。Bot・Webhook による自動投稿と、システムメッセージは除く。
 * ただし relayNames に挙げた名前の Webhook の投稿は通知する。
 * @param {any} message
 * @param {string[]} [relayNames]
 */
export function isNotifiable(message, relayNames = []) {
	if (isRelayed(message, relayNames)) return message.type === MESSAGE_TYPES.DEFAULT;
	if (message.author?.bot || message.webhook_id) return false;
	return [MESSAGE_TYPES.DEFAULT, MESSAGE_TYPES.REPLY, MESSAGE_TYPES.MEMBER_JOIN].includes(message.type);
}

/** Slack の mrkdwn で特別な意味を持つ文字を無効にする。 */
export function escapeSlack(text) {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** @param {any} user */
function displayName(user) {
	return user?.global_name || user?.username || '不明なユーザー';
}

/**
 * 本文を、Discord を開かなくても読める短い文に整える。改行は残し、3行・140字までにする。
 * @param {any} message
 * @param {Map<string, any>} channels
 * @param {{ lines?: number, length?: number }} [limits]
 * @returns {string[]} 1行ずつの配列
 */
export function excerpt(message, channels, { lines: maxLines = EXCERPT_LINES, length = EXCERPT_LENGTH } = {}) {
	const users = new Map((message.mentions ?? []).map((u) => [u.id, displayName(u)]));
	const text = (message.content ?? '')
		.replace(/<@!?(\d+)>/g, (_, id) => `@${users.get(id) ?? 'ユーザー'}`)
		.replace(/<@&\d+>/g, '@ロール')
		.replace(/<#(\d+)>/g, (_, id) => `#${channels.get(id)?.name ?? 'チャンネル'}`)
		.replace(/<a?:(\w+):\d+>/g, ':$1:')
		// Discord の書式を Slack に合わせる（太字、プレビューを止める <URL>）
		.replace(/\*\*(.+?)\*\*/g, '*$1*')
		.replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
	const allLines = text
		.split(/\r?\n/)
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter(Boolean);

	const lines = [];
	let remaining = length;
	for (const line of allLines.slice(0, maxLines)) {
		const chars = [...line];
		lines.push(chars.slice(0, remaining).join(''));
		remaining -= Math.min(chars.length, remaining);
		if (remaining === 0) break;
	}
	const shown = lines.reduce((n, line) => n + [...line].length, 0);
	const total = allLines.reduce((n, line) => n + [...line].length, 0);
	if (shown < total) lines[lines.length - 1] += '…';

	const files = (message.attachments?.length ?? 0) + (message.sticker_items?.length ?? 0);
	if (files > 0) {
		if (lines.length === 0) lines.push(`（添付 ${files}件）`);
		else lines[lines.length - 1] += `（添付 ${files}件）`;
	}
	return lines.length > 0 ? lines : ['（本文なし）'];
}

/**
 * スレッドなら「#親チャンネル › スレッド名」、それ以外は「#チャンネル名」。
 * @param {any} channel
 * @param {Map<string, any>} channels
 */
export function channelLabel(channel, channels) {
	const parent = channel.parent_id ? channels.get(channel.parent_id) : null;
	return parent && parent.type !== 4 ? `#${parent.name} › ${channel.name}` : `#${channel.name}`;
}

/**
 * @param {string} guildId
 * @param {string} channelId
 * @param {string} messageId
 */
export function messageUrl(guildId, channelId, messageId) {
	return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

/**
 * 日本時間の時刻。通知した日と違う日の投稿は日付も付ける。
 * @param {number} ms
 * @param {number} now
 */
export function formatTime(ms, now) {
	const jst = (t) => new Date(t + 9 * 60 * 60 * 1000);
	const d = jst(ms);
	const hm = `${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
	return jst(now).toISOString().slice(0, 10) === d.toISOString().slice(0, 10) ? hm : `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm}`;
}

/**
 * Slack に送る本文を組み立てる。チャンネルごとにまとめ、投稿は引用の形で並べる。時刻のあとの「URL」から Discord の投稿を開ける。
 * 1行目はスマホの通知にも出るので、チャンネル別の件数を入れる。
 * @param {{ guildId: string, items: { channel: any, message: any }[], channels: Map<string, any>, now?: number, relayNames?: string[] }} params
 */
export function buildSlackText({ guildId, items, channels, now = Date.now(), relayNames = [] }) {
	/** @type {Map<string, { channel: any, message: any }[]>} */
	const groups = new Map();
	for (const item of items) {
		const label = channelLabel(item.channel, channels);
		groups.set(label, [...(groups.get(label) ?? []), item]);
	}
	const summary = [...groups].map(([label, group]) => `${label} ${group.length}件`).join('・');
	const lines = [escapeSlack(`Discord に新しい投稿 ${items.length}件（${summary}）`)];

	let shown = 0;
	for (const [label, group] of groups) {
		if (shown >= MAX_ITEMS) break;
		lines.push('', `*${escapeSlack(label)}*`);
		for (const { channel, message } of group) {
			if (shown >= MAX_ITEMS) break;
			shown++;
			const who = escapeSlack(displayName(message.author));
			const time = formatTime(message.timestamp ? Date.parse(message.timestamp) : timeFromSnowflake(message.id), now);
			const url = messageUrl(guildId, channel.id, message.id);
			if (message.type === MESSAGE_TYPES.MEMBER_JOIN) {
				lines.push(`> ${who}さんがサーバーに参加しました　${time}（<${url}|URL>）`);
			} else {
				const limits = isRelayed(message, relayNames) ? { lines: RELAY_LINES, length: RELAY_LENGTH } : undefined;
				lines.push(`> *${who}*　${time}（<${url}|URL>）`, ...excerpt(message, channels, limits).map((line) => `> ${escapeSlack(line)}`));
			}
		}
	}
	if (items.length > shown) lines.push('', `ほか ${items.length - shown}件は Discord で確認してください`);
	return lines.join('\n');
}
