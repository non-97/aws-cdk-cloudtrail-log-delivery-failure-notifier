import * as cdk from 'aws-cdk-lib/core';
import { Template } from 'aws-cdk-lib/assertions';
import { NotificationStack } from '../lib/notification-stack';

const baseNotificationConfig = {
  monitoredTrailNames: ['test-trail'],
  scheduleIntervalMinutes: 5,
  slackWorkspaceId: 'T00000000',
  slackChannelId: 'C00000000',
};

const synth = () => {
  const app = new cdk.App();
  const stack = new NotificationStack(app, 'TestNotificationStack', {
    env: { region: 'us-east-1' },
    notificationConfig: baseNotificationConfig,
  });
  return Template.fromStack(stack);
};

test('Step Functions ステートマシンが作成される', () => {
  const template = synth();

  template.resourceCountIs('AWS::StepFunctions::StateMachine', 1);
  template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
    StateMachineType: 'STANDARD',
    TracingConfiguration: { Enabled: true },
  });
});

test('通知用のSNSトピックが作成される', () => {
  const template = synth();
  template.resourceCountIs('AWS::SNS::Topic', 1);
});

test('Q Developer in chat applications (Chatbot) のSlackチャンネル設定が作成される', () => {
  const template = synth();

  template.hasResourceProperties('AWS::Chatbot::SlackChannelConfiguration', {
    SlackWorkspaceId: 'T00000000',
    SlackChannelId: 'C00000000',
  });
});

test('指定した間隔でStep Functionsを起動するScheduleが作成される', () => {
  const template = synth();

  template.hasResourceProperties('AWS::Scheduler::Schedule', {
    ScheduleExpression: 'rate(5 minutes)',
  });
});

test('SlackワークスペースID/チャンネルIDが未設定(プレースホルダー)のままだとsynth時にエラーになる', () => {
  const app = new cdk.App();

  expect(
    () =>
      new NotificationStack(app, 'TestNotificationStackInvalid', {
        env: { region: 'us-east-1' },
        notificationConfig: {
          ...baseNotificationConfig,
          slackWorkspaceId: 'REPLACE_ME_SLACK_WORKSPACE_ID',
        },
      }),
  ).toThrow(/slackWorkspaceId/);
});
