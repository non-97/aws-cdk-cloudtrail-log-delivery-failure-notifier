#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { appConfig } from '../lib/config';
import { CloudTrailStack } from '../lib/cloud-trail-stack';
import { NotificationStack } from '../lib/notification-stack';

const app = new cdk.App();

new CloudTrailStack(app, 'CloudTrailStack', {
  env: appConfig.env,
  cloudTrailConfig: appConfig.cloudTrail,
});

new NotificationStack(app, 'NotificationStack', {
  env: appConfig.env,
  notificationConfig: appConfig.notification,
});
