export interface AppConfig {
  readonly env: {
    readonly account?: string;
    readonly region: string;
  };
  readonly cloudTrail: {
    /** CloudTrailの物理名。通知スタックが get-trail-status で名前指定するため固定名にする */
    readonly trailName: string;
    /**
     * true にすると KMS キーポリシーから CloudTrail サービスプリンシパルへの許可を外し、
     * ログ配信失敗を意図的に再現する。
     * @default false
     */
    readonly denyCloudTrailKmsAccess: boolean;
    /**
     * true にすると証跡自身のログ配信先バケットもS3データイベントの監視対象に含める。
     * CloudTrailが自身のログファイルをこのバケットに書き込む操作自体が新しいデータイベントとして
     * 記録され続け、無限ループでログとコストが増殖するため、通常運用では必ず false にする。
     * 無限ループの再現検証用のフラグ。
     * @default false
     */
    readonly includeLogBucketInDataEvents: boolean;
  };
  readonly notification: {
    /** get-trail-status の監視対象trail名配列。cloudTrail.trailName を含めて指定する */
    readonly monitoredTrailNames: string[];
    /** Step Functionsの定期実行間隔(分) */
    readonly scheduleIntervalMinutes: number;
    /** Q Developer in chat applications コンソールで事前連携したSlackワークスペースID */
    readonly slackWorkspaceId: string;
    /** Q Developer in chat applications コンソールで事前連携したSlackチャンネルID */
    readonly slackChannelId: string;
  };
}

export const appConfig: AppConfig = {
  env: {
    region: "us-east-1",
  },
  cloudTrail: {
    trailName: "cloudtrail-log-delivery-failure-notifier-trail",
    denyCloudTrailKmsAccess: false,
    includeLogBucketInDataEvents: false,
  },
  notification: {
    monitoredTrailNames: ["cloudtrail-log-delivery-failure-notifier-trail"],
    scheduleIntervalMinutes: 5,
    slackWorkspaceId: "T0A74KE0G78",
    slackChannelId: "C0A76LPE6FL",
  },
};
