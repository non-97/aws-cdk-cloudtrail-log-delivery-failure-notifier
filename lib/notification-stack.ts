import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as chatbot from 'aws-cdk-lib/aws-chatbot';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as schedulerTargets from 'aws-cdk-lib/aws-scheduler-targets';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { AppConfig } from './config';

export interface NotificationStackProps extends cdk.StackProps {
  readonly notificationConfig: AppConfig['notification'];
}

export class NotificationStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: NotificationStackProps) {
    super(scope, id, props);

    const { monitoredTrailNames, scheduleIntervalMinutes, slackWorkspaceId, slackChannelId } =
      props.notificationConfig;

    if (slackWorkspaceId.startsWith('REPLACE_ME') || slackChannelId.startsWith('REPLACE_ME')) {
      throw new Error(
        'lib/config.ts の notification.slackWorkspaceId / notification.slackChannelId に実際の値を設定してください（Q Developer in chat applications コンソールで事前連携が必要です）。',
      );
    }

    const trailArns = monitoredTrailNames.map((trailName) =>
      cdk.Stack.of(this).formatArn({
        service: 'cloudtrail',
        resource: 'trail',
        resourceName: trailName,
      }),
    );

    const topic = new sns.Topic(this, 'Topic');

    new chatbot.SlackChannelConfiguration(this, 'SlackChannel', {
      slackChannelConfigurationName: 'cloudtrail-log-delivery-failure-notifier',
      slackWorkspaceId,
      slackChannelId,
      notificationTopics: [topic],
      loggingLevel: chatbot.LoggingLevel.INFO,
    });

    const stateMachine = this.createStateMachine(topic, monitoredTrailNames, trailArns);

    new scheduler.Schedule(this, 'Schedule', {
      schedule: scheduler.ScheduleExpression.rate(cdk.Duration.minutes(scheduleIntervalMinutes)),
      target: new schedulerTargets.StepFunctionsStartExecution(stateMachine, {}),
    });
  }

  private createStateMachine(
    topic: sns.ITopic,
    monitoredTrailNames: string[],
    trailArns: string[],
  ): sfn.StateMachine {
    // Mapの各要素(trail名)を後続ステートでも参照できるよう変数に退避する
    const captureTrailName = sfn.Pass.jsonata(this, 'CaptureTrailName', {
      assign: {
        trailName: '{% $states.input %}',
      },
    });

    const getTrailStatus = tasks.CallAwsService.jsonata(this, 'GetTrailStatus', {
      service: 'cloudtrail',
      action: 'getTrailStatus',
      iamResources: trailArns,
      parameters: {
        Name: '{% $trailName %}',
      },
      // LatestDeliveryError はエラーが無い場合レスポンスにフィールド自体が存在せず、
      // 素直に参照すると $states.result.LatestDeliveryError が undefined を返し
      // Assign が States.QueryEvaluationError になる。$exists() で必ず文字列にフォールバックする。
      assign: {
        latestDeliveryError:
          "{% $exists($states.result.LatestDeliveryError) ? $states.result.LatestDeliveryError : '' %}",
      },
    });
    getTrailStatus.addRetry({
      errors: ['States.ALL'],
      interval: cdk.Duration.seconds(2),
      maxAttempts: 3,
      backoffRate: 2.0,
    });

    const publishAlert = tasks.SnsPublish.jsonata(this, 'PublishAlert', {
      topic,
      subject: 'CloudTrailログ配信エラーを検知しました',
      message: sfn.TaskInput.fromText(this.buildSnsMessageJsonata()),
    });
    publishAlert.addRetry({
      errors: ['States.ALL'],
      interval: cdk.Duration.seconds(2),
      maxAttempts: 3,
      backoffRate: 2.0,
    });

    const noDeliveryError = sfn.Pass.jsonata(this, 'NoDeliveryError');

    const hasDeliveryError = sfn.Choice.jsonata(this, 'HasDeliveryError')
      .when(
        sfn.Condition.jsonata("{% $latestDeliveryError != '' %}"),
        publishAlert,
      )
      .otherwise(noDeliveryError);

    const map = sfn.Map.jsonata(this, 'CheckEachTrail', {
      items: sfn.ProvideItems.jsonArray(monitoredTrailNames),
    });
    map.itemProcessor(captureTrailName.next(getTrailStatus).next(hasDeliveryError));

    return new sfn.StateMachine(this, 'StateMachine', {
      definitionBody: sfn.DefinitionBody.fromChainable(map),
      stateMachineType: sfn.StateMachineType.STANDARD,
      timeout: cdk.Duration.minutes(5),
      tracingEnabled: true,
    });
  }

  /**
   * SNSにPublishするChatbot Custom Notification形式のJSONを構築するJSONata式。
   * $trailName / $latestDeliveryError は GetTrailStatus 実行時に assign された変数。
   */
  private buildSnsMessageJsonata(): string {
    const description = [
      "'CloudTrail のログ配信でエラーが発生しています。\\n\\n'",
      "'- *Trail名* : `' & $trailName & '`\\n'",
      "'- *LatestDeliveryError* : `' & $latestDeliveryError & '`\\n\\n'",
      "'KMSキーポリシーまたはS3バケットポリシーの設定を確認してください。'",
    ].join(' & ');

    const payload = `{
      "version": "1.0",
      "source": "custom",
      "content": {
        "textType": "client-markdown",
        "title": ":rotating_light: CloudTrail ログ配信エラー検知",
        "description": ${description}
      }
    }`;

    return `{% $string(${payload}) %}`;
  }
}
