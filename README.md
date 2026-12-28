# kzjs-discord-slack-notify

Kanazawa.js の Discord サーバーに新しい投稿があったら、Slack に知らせます。GitHub Actions で10分ごとに確認します。

## 通知の内容

新しい投稿があった回だけ、Slack にまとめて1件投稿します。

```
Discord に新しい投稿 3件（#雑談 2件・#玄関 1件）

#雑談
> taro　16:52（URL）
> 来月の LT のテーマを迷っています。
> 候補は…
> hanako　16:55（URL）
> いいですね！

#玄関
> jiro さんがサーバーに参加しました　16:57（URL）
```

- 対象は、Bot が読めるすべてのチャンネルとスレッドです。
- Bot や Webhook による自動投稿（イベントの告知、GitHub の通知など）は除きます。ただし、#通知 に届くサイトの自動処理「Kanazawa.js 自動通知」の投稿（毎朝の申込状況、リマインド、失敗の知らせ）は転送し、本文を15行・800字まで載せます。転送する Webhook の名前は、ワークフローの `RELAY_WEBHOOK_NAMES` で変えられます。
- 1行目にチャンネル別の件数を入れます。スマホの通知に出るのはこの行です。
- 投稿はチャンネルごとにまとめ、名前と時刻（日本時間）、本文の順に並べます。時刻のあとの「URL」から、Discord の投稿を開いて返信できます。
- 本文は改行を残し、3行・140字までにします。一度に並べるのは20件までで、それより多いときは件数だけを書きます。
- 投稿から通知までは10〜20分ほどかかります。GitHub Actions の定期実行は、指定した時刻より遅れることがあるためです。

## しくみ

- 前回成功した実行の開始時刻から、今回の実行の開始時刻までの投稿を通知します。前回の時刻は GitHub Actions の実行履歴から取るので、どこまで通知したかを保存する必要はありません。
- 実行が失敗したときは、次に成功した実行がその分もまとめて通知します。さかのぼるのは最大3日です。
- このリポジトリは公開しているため、実行ログには件数だけを出し、投稿の内容や名前は出しません。

## 設定

### 1. Slack の Incoming Webhook

1. 通知先の Slack ワークスペースに、プライベートチャンネルを作ります。
2. https://api.slack.com/apps で「Create New App」→「From scratch」を選び、アプリを作ります。
3. 「Incoming Webhooks」をオンにし、「Add New Webhook to Workspace」で 1. のチャンネルを選びます。
4. 表示された Webhook URL を、このリポジトリの Secret `SLACK_WEBHOOK_URL` に登録します。

### 2. Discord の Bot

1. https://discord.com/developers/applications で「New Application」を選び、アプリを作ります（例：Kanazawa.js Slack通知）。
2. 「Installation」の画面で「Install Link」を None にします（そのままだと Public Bot をオフにできません）。
3. 「Bot」の画面で次のように設定します。
   - 「Public Bot」をオフにする（ほかの人がサーバーに追加できないようにする）。
   - 「Message Content Intent」をオンにする（オフのままだと本文を読めず、「（本文なし）」と通知されます）。
   - 「Reset Token」でトークンを発行し、Secret `DISCORD_BOT_TOKEN` に登録する。
4. 「General Information」の Application ID を使って、次の URL を開き、Kanazawa.js サーバーに追加します。権限は「チャンネルを見る」と「メッセージ履歴を読む」だけです。

   ```
   https://discord.com/oauth2/authorize?client_id=<Application ID>&scope=bot&permissions=66560
   ```

5. 非公開のカテゴリ（Contributor）は、カテゴリの権限に Bot のロールを追加し、「チャンネルを見る」と「メッセージ履歴を読む」を許可します。@everyone で拒否されているので、緑のチェック（許可）にする必要があります。カテゴリと同期していないチャンネルは、同期するか、同じ許可を付けます。

### 3. 動作確認

Actions の「Notify」→「Run workflow」で手動実行し、ログに「新しい投稿: n件」と出ることを確認します。

- `lookback_minutes`：前回の実行に関係なく、指定した分数だけさかのぼって確認します。すでに通知した投稿も、もう一度通知します。
- `dry_run`：Slack に送りません。

ログに「履歴を読めない可能性があるチャンネル」と出たときは、そのチャンネル（ID）で Bot のロールに「メッセージ履歴を読む」が許可されているか確認してください。この権限がないと、Discord はエラーにせず空の結果を返します。最後の投稿が削除された場合にも出ることがあります。

手元で通知の文面を確かめるときは、Slack に送らずに表示だけします。

```sh
DISCORD_BOT_TOKEN=... DISCORD_GUILD_ID=769485511826997258 LOOKBACK_MINUTES=1440 npm run notify
```

## 定期実行が止まらないようにする

公開リポジトリでは、60日間更新がないと定期実行が止まります。1日1回 `keepalive` ジョブでワークフローを有効化し直して、止まらないようにしています。それでも止まったときは、Actions の画面から有効にし直してください。

## テスト

```sh
npm test
```
