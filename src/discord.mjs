const API = 'https://discord.com/api/v10';
const DISCORD_EPOCH = 1420070400000n;

// 本文を持つ投稿として扱う種類（通常の投稿・返信）と、サーバーへの参加
export const MESSAGE_TYPES = { DEFAULT: 0, MEMBER_JOIN: 7, REPLY: 19 };

// メッセージを読めるチャンネルの種類（テキスト・ボイス内チャット・アナウンス・スレッド）
const READABLE_CHANNEL_TYPES = new Set([0, 2, 5, 10, 11, 12]);

/**
 * 時刻（ミリ秒）を、その時刻の Snowflake ID に変換する。
 * @param {number} ms
 */
export function snowflakeFromTime(ms) {
	return (BigInt(Math.floor(ms)) - DISCORD_EPOCH) << 22n;
}

/**
 * Snowflake ID から作成時刻（ミリ秒）を取り出す。
 * @param {string} id
 */
export function timeFromSnowflake(id) {
	return Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
}

/**
 * 期間内に新しい投稿がありうるチャンネルかを、最後の投稿の ID で判定する。
 * @param {{ type: number, last_message_id?: string | null }} channel
 * @param {bigint} after
 */
export function mayHaveNewMessages(channel, after) {
	return READABLE_CHANNEL_TYPES.has(channel.type) && Boolean(channel.last_message_id) && BigInt(channel.last_message_id) > after;
}

/**
 * @param {string} token
 * @param {typeof fetch} [fetchImpl]
 */
export function createDiscordClient(token, fetchImpl = fetch) {
	async function get(path) {
		for (let attempt = 0; attempt < 5; attempt++) {
			const response = await fetchImpl(API + path, {
				headers: { Authorization: `Bot ${token}`, 'User-Agent': 'DiscordBot (kzjs-discord-slack-notify, 1.0)' },
			});
			if (response.status === 429) {
				const { retry_after: retryAfter = 1 } = await response.json();
				await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000 + 200));
				continue;
			}
			// 閲覧を許可されていないチャンネルは読み飛ばす
			if (response.status === 403) return null;
			if (!response.ok) throw new Error(`Discord API ${path} が失敗しました: ${response.status}`);
			return response.json();
		}
		throw new Error(`Discord API ${path} がレート制限で失敗しました`);
	}

	return {
		/** @param {string} guildId */
		async listChannels(guildId) {
			const [channels, threads] = await Promise.all([get(`/guilds/${guildId}/channels`), get(`/guilds/${guildId}/threads/active`)]);
			// サーバーのチャンネル一覧を読めないのは、Bot がサーバーにいないか権限が足りないとき。0件として扱わず失敗にする
			if (channels === null) throw new Error('サーバーのチャンネル一覧を読めません。Bot がサーバーに追加されているか確認してください');
			return [...channels, ...(threads?.threads ?? [])];
		},
		/**
		 * after より後の投稿を古い順に返す。チャンネルを読めないときは null。
		 * @param {string} channelId
		 * @param {bigint} after
		 */
		async listMessagesAfter(channelId, after) {
			const messages = [];
			let cursor = after;
			for (;;) {
				const page = await get(`/channels/${channelId}/messages?limit=100&after=${cursor}`);
				if (page === null) return null;
				messages.push(...page);
				if (page.length < 100) break;
				cursor = page.reduce((max, m) => (BigInt(m.id) > max ? BigInt(m.id) : max), cursor);
			}
			return messages.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
		},
	};
}
