# CloudTrailログ配信失敗通知

CloudTrailのログ配信がS3への書き込みに失敗しても、CloudTrail自体には能動的に通知する仕組みがない。この状態を解消するため、`get-trail-status`の`LatestDeliveryError`をStep Functionsで定期的にポーリングし、値が存在すればAmazon Q Developer in chat applications経由でSlackに通知するCDKプロジェクト。

## 構成

2つの独立したスタックで構成する。設定は`lib/config.ts`に集約し、両スタックがこれを参照する。

### CloudTrailStack (`lib/cloud-trail-stack.ts`)

- CloudTrail証跡
  - S3のデータイベントのみ取得する
  - 管理イベントは取得しない
  - 証跡自身のログ配信先バケットは監視対象から除外する
- ログ配信先のS3バケット
- 証跡を暗号化するKMSキー

### NotificationStack (`lib/notification-stack.ts`)

- Step Functionsステートマシン
  - 監視対象の証跡ごとに`get-trail-status`を呼び出す
  - `LatestDeliveryError`が存在すればSNSへ通知する
- SNSトピック
- Amazon Q Developer in chat applicationsのSlackチャンネル設定
- EventBridge Schedulerによる定期実行

## 既知の問題への対応: S3データイベントの無限ループ

過去のバージョンでは`trail.logAllS3DataEvents()`でアカウント内の全S3バケットのデータイベントを取得する設定にしていたため、証跡自身のログ配信先バケットも監視対象に含まれていた。CloudTrailがログファイルをこのバケットに書き込む操作自体もS3のデータイベントであるため、その書き込みがまた新しいデータイベントとして記録され、その記録のための書き込みがさらに新しいデータイベントを生む再帰的な増殖が実際のデプロイで発生することを確認した。放置するとS3オブジェクト数とCloudTrailのデータイベント課金が際限なく増え続ける。

CloudTrailのコンソールにはこの問題に対応する「Recursive logging」という設定があるが、`AWS::CloudTrail::Trail`のCloudFormationプロパティにはこれに対応する項目が存在せず、CDKやCloudFormationからは有効化できない。

このため`CloudTrailStack`はAdvanced Event Selectorsを使い、`resources.ARN`フィールドに`NotStartsWith`条件で証跡自身のログ配信先バケットを指定し、それ以外の全S3バケットのデータイベントだけを取得する設定にしている。L2の`Trail`はAdvanced Event Selectorsを直接構成する手段を持たないため、`trail.node.defaultChild`から取得した`CfnTrail`の`eventSelectors`をクリアしたうえで`advancedEventSelectors`を設定している。この除外条件は`lib/config.ts`の`cloudTrail.includeLogBucketInDataEvents`で切り替えられる。trueにすると除外条件が外れ、無限ループを意図的に再現できる。

無限ループが発生した場合は、CloudTrailコンソールまたは`pnpm exec cdk destroy --all`で証跡のログ記録を止め、ログ配信先バケットに溜まったオブジェクトを削除し、CloudTrailのデータイベント課金を確認すること。

## 事前準備

Slackへの通知にはAmazon Q Developer in chat applicationsを使う。CDKからはSlackワークスペースとの連携自体を作成できないため、デプロイ前に以下を手動で行う。

1. Amazon Q Developer in chat applicationsのコンソールで、通知先のSlackワークスペースを連携する
2. 連携したワークスペースIDと、通知先チャンネルのチャンネルIDを控える

## 設定

`lib/config.ts`の`appConfig`を編集する。

| 項目 | 説明 |
| --- | --- |
| `cloudTrail.trailName` | CloudTrail証跡の物理名。`get-trail-status`で名前指定するため固定名にする |
| `cloudTrail.denyCloudTrailKmsAccess` | trueにするとKMSキーポリシーからCloudTrailへの許可を外し、ログ配信失敗を意図的に再現できる。通常運用ではfalse |
| `cloudTrail.includeLogBucketInDataEvents` | trueにすると証跡自身のログ配信先バケットもS3データイベントの監視対象に含め、無限ループを意図的に再現できる。通常運用ではfalse |
| `notification.monitoredTrailNames` | `get-trail-status`の監視対象証跡名の配列。`cloudTrail.trailName`を含めて指定する |
| `notification.scheduleIntervalMinutes` | Step Functionsの定期実行間隔(分) |
| `notification.slackWorkspaceId` | 事前準備で連携したSlackワークスペースID |
| `notification.slackChannelId` | 通知先のSlackチャンネルID |

`notification.slackWorkspaceId` / `notification.slackChannelId`が未設定のまま(プレースホルダーの`REPLACE_ME_...`のまま)だと、`NotificationStack`の作成時にエラーになる。

## デプロイ

```
pnpm install
pnpm exec cdk deploy --all
```

## 動作確認

`lib/config.ts`の`cloudTrail.denyCloudTrailKmsAccess`をtrueに変更して再デプロイすると、CloudTrailがログをS3に書き込めなくなる。この状態で`notification.scheduleIntervalMinutes`で指定した間隔だけ待つと、Step FunctionsがKMSキーの権限不足によるログ配信エラーを検知し、Slackに通知が届く。確認後はfalseに戻して再デプロイする。

## 開発コマンド

* `pnpm test` ユニットテストを実行する
* `pnpm exec cdk synth` 型チェックとCloudFormationテンプレートの合成を行う
* `pnpm exec cdk diff` デプロイ済みのスタックとの差分を確認する
* `pnpm exec cdk deploy --all` 両方のスタックをデプロイする
* `pnpm exec cdk destroy --all` 両方のスタックを削除する
