import { MESSAGE_TYPES } from './discord.mjs';

const EXCERPT_LENGTH = 100;
const MAX_ITEMS = 20;

/**
 * Slack への通知に含める投稿かを判定する。Bot・Webhook による自動投稿と、システムメッセージは除く。
 * @param {any} message
 */
export function isNotifiable(message) {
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
 * 本文を、Discord を開かなくても読める短い文に整える。
 * @param {any} message
 * @param {Map<string, any>} channels
 */
export function excerpt(message, channels) {
	const users = new Map((message.mentions ?? []).map((u) => [u.id, displayName(u)]));
	let text = (message.content ?? '')
		.replace(/<@!?(\d+)>/g, (_, id) => `@${users.get(id) ?? 'ユーザー'}`)
		.replace(/<@&\d+>/g, '@ロール')
		.replace(/<#(\d+)>/g, (_, id) => `#${channels.get(id)?.name ?? 'チャンネル'}`)
		.replace(/<a?:(\w+):\d+>/g, ':$1:')
		.replace(/\s+/g, ' ')
		.trim();
	if ([...text].length > EXCERPT_LENGTH) text = `${[...text].slice(0, EXCERPT_LENGTH).join('')}…`;

	const files = (message.attachments?.length ?? 0) + (message.sticker_items?.length ?? 0);
	if (files > 0) text = text ? `${text}（添付 ${files}件）` : `（添付 ${files}件）`;
	return text || '（本文なし）';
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
 * Slack に送る本文を組み立てる。
 * @param {{ guildId: string, items: { channel: any, message: any }[], channels: Map<string, any> }} params
 */
export function buildSlackText({ guildId, items, channels }) {
	const lines = [`Discord に新しい投稿があります（${items.length}件）`];
	for (const { channel, message } of items.slice(0, MAX_ITEMS)) {
		const where = escapeSlack(channelLabel(channel, channels));
		const who = escapeSlack(displayName(message.author));
		const url = messageUrl(guildId, channel.id, message.id);
		if (message.type === MESSAGE_TYPES.MEMBER_JOIN) {
			lines.push(`• ${where}　${who}さんがサーバーに参加しました <${url}|見る>`);
		} else {
			lines.push(`• ${where}　${who}さん：${escapeSlack(excerpt(message, channels))}`, `　<${url}|Discord で返信する>`);
		}
	}
	if (items.length > MAX_ITEMS) lines.push(`ほか ${items.length - MAX_ITEMS}件`);
	return lines.join('\n');
}
