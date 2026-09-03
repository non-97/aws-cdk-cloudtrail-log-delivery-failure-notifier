import * as cdk from 'aws-cdk-lib/core';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { CloudTrailStack } from '../lib/cloud-trail-stack';

const synth = (overrides: Partial<{ denyCloudTrailKmsAccess: boolean; includeLogBucketInDataEvents: boolean }> = {}) => {
  const app = new cdk.App();
  const stack = new CloudTrailStack(app, 'TestCloudTrailStack', {
    env: { region: 'us-east-1' },
    cloudTrailConfig: {
      trailName: 'test-trail',
      denyCloudTrailKmsAccess: false,
      includeLogBucketInDataEvents: false,
      ...overrides,
    },
  });
  return Template.fromStack(stack);
};

test('S3のデータイベントのみを取得するマルチリージョン証跡が作成される', () => {
  const template = synth();

  template.hasResourceProperties('AWS::CloudTrail::Trail', {
    TrailName: 'test-trail',
    IsMultiRegionTrail: true,
    EnableLogFileValidation: true,
    AdvancedEventSelectors: Match.arrayWith([
      Match.objectLike({
        FieldSelectors: Match.arrayWith([
          Match.objectLike({ Field: 'eventCategory', Equals: ['Data'] }),
          Match.objectLike({ Field: 'resources.type', Equals: ['AWS::S3::Object'] }),
        ]),
      }),
    ]),
  });
});

test('includeLogBucketInDataEvents が false (デフォルト) の場合、証跡自身のログ配信先バケットはS3データイベントの監視対象から除外される(無限ループ防止)', () => {
  const template = synth();

  const trails = template.findResources('AWS::CloudTrail::Trail');
  const [trail] = Object.values(trails);
  const [selector] = trail.Properties.AdvancedEventSelectors as Array<{
    FieldSelectors: Array<{ Field: string; NotStartsWith?: unknown[] }>;
  }>;
  const arnSelector = selector.FieldSelectors.find((f) => f.Field === 'resources.ARN');

  expect(arnSelector?.NotStartsWith).toBeDefined();
});

test('includeLogBucketInDataEvents が true の場合、除外条件が付かず全バケットが対象になる(無限ループの再現用)', () => {
  const template = synth({ includeLogBucketInDataEvents: true });

  const trails = template.findResources('AWS::CloudTrail::Trail');
  const [trail] = Object.values(trails);
  const [selector] = trail.Properties.AdvancedEventSelectors as Array<{
    FieldSelectors: Array<{ Field: string; NotStartsWith?: unknown[] }>;
  }>;
  const arnSelector = selector.FieldSelectors.find((f) => f.Field === 'resources.ARN');

  expect(arnSelector).toBeUndefined();
});

test('KMSキーで暗号化されたS3バケットが作成される', () => {
  const template = synth();

  template.hasResourceProperties('AWS::S3::Bucket', {
    BucketEncryption: {
      ServerSideEncryptionConfiguration: Match.arrayWith([
        Match.objectLike({
          ServerSideEncryptionByDefault: Match.objectLike({ SSEAlgorithm: 'aws:kms' }),
        }),
      ]),
    },
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
});

test('denyCloudTrailKmsAccess が false の場合、KMSキーポリシーにCloudTrailへの許可が含まれる', () => {
  const template = synth();

  template.hasResourceProperties('AWS::KMS::Key', {
    KeyPolicy: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Sid: 'AllowCloudTrailEncryptLogs',
          Principal: { Service: 'cloudtrail.amazonaws.com' },
          Action: 'kms:GenerateDataKey*',
        }),
        Match.objectLike({
          Sid: 'AllowCloudTrailAccess',
          Principal: { Service: 'cloudtrail.amazonaws.com' },
          Action: 'kms:DescribeKey',
        }),
      ]),
    },
  });
});

test('denyCloudTrailKmsAccess が true の場合、KMSキーポリシーにCloudTrailへの許可が含まれない(配信失敗を再現)', () => {
  const template = synth({ denyCloudTrailKmsAccess: true });

  const keys = template.findResources('AWS::KMS::Key');
  const [key] = Object.values(keys);
  const statements = (key.Properties.KeyPolicy.Statement as Array<{ Principal?: { Service?: string } }>);

  expect(statements.some((s) => s.Principal?.Service === 'cloudtrail.amazonaws.com')).toBe(false);
});
