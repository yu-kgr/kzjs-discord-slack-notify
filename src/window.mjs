// 前回の成功から間が空きすぎたとき（停止していた場合など）に、さかのぼる上限
export const MAX_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
// 初めて動かすときにさかのぼる時間
export const FIRST_RUN_LOOKBACK_MS = 15 * 60 * 1000;

/**
 * 今回通知する期間 [start, end) を決める。
 * 前回成功した実行の開始時刻から、今回の実行の開始時刻まで。実行ごとに期間が重ならず、途切れもしない。
 * 失敗した実行は期間を進めないので、次に成功したときにまとめて通知する。
 * @param {{ currentStartedAt: number, previousStartedAts: number[] }} params
 */
export function notifyWindow({ currentStartedAt, previousStartedAts }) {
	const previous = previousStartedAts.filter((t) => t < currentStartedAt);
	const last = previous.length > 0 ? Math.max(...previous) : currentStartedAt - FIRST_RUN_LOOKBACK_MS;
	const start = Math.max(last, currentStartedAt - MAX_LOOKBACK_MS);
	return { start, end: currentStartedAt, truncated: start > last };
}

/**
 * GitHub Actions の実行履歴から、今回と、成功した過去の実行の開始時刻を取る。
 * @param {{ token: string, repository: string, runId: string, fetchImpl?: typeof fetch }} params
 */
export async function fetchRunTimes({ token, repository, runId, fetchImpl = fetch }) {
	const get = async (path) => {
		const response = await fetchImpl(`https://api.github.com/repos/${repository}${path}`, {
			headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
		});
		if (!response.ok) throw new Error(`GitHub API ${path} が失敗しました: ${response.status}`);
		return response.json();
	};
	const current = await get(`/actions/runs/${runId}`);
	const { workflow_runs: runs } = await get(`/actions/workflows/${current.workflow_id}/runs?status=success&per_page=10`);
	return {
		currentStartedAt: Date.parse(current.run_started_at),
		previousStartedAts: runs.filter((run) => String(run.id) !== String(runId)).map((run) => Date.parse(run.run_started_at)),
	};
}
