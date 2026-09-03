import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import * as cloudtrail from 'aws-cdk-lib/aws-cloudtrail';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { AppConfig } from './config';

export interface CloudTrailStackProps extends cdk.StackProps {
  readonly cloudTrailConfig: AppConfig['cloudTrail'];
}

export class CloudTrailStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: CloudTrailStackProps) {
    super(scope, id, props);

    const { trailName, denyCloudTrailKmsAccess, includeLogBucketInDataEvents } = props.cloudTrailConfig;

    // get-trail-status で名前指定するため、trail の物理名は synth 時に確定させる
    const trailArn = cdk.Stack.of(this).formatArn({
      service: 'cloudtrail',
      resource: 'trail',
      resourceName: trailName,
    });

    // Trail L2 は S3 バケットポリシーは自動生成するが、KMS キーポリシーは自動生成しない。
    // denyCloudTrailKmsAccess で CloudTrail への許可を出す/出さないを完全にコントロールするため、
    // キーポリシーは feature flag の挙動に依存させず、ここで完全に組み立てる。
    const key = new kms.Key(this, 'Key', {
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      policy: new iam.PolicyDocument({
        statements: [
          new iam.PolicyStatement({
            sid: 'EnableIamUserPermissions',
            effect: iam.Effect.ALLOW,
            principals: [new iam.AccountRootPrincipal()],
            actions: ['kms:*'],
            resources: ['*'],
          }),
          ...(denyCloudTrailKmsAccess
            ? []
            : [
                new iam.PolicyStatement({
                  sid: 'AllowCloudTrailEncryptLogs',
                  effect: iam.Effect.ALLOW,
                  principals: [new iam.ServicePrincipal('cloudtrail.amazonaws.com')],
                  actions: ['kms:GenerateDataKey*'],
                  resources: ['*'],
                  conditions: {
                    StringEquals: { 'aws:SourceArn': trailArn },
                    StringLike: {
                      'kms:EncryptionContext:aws:cloudtrail:arn': `arn:${cdk.Aws.PARTITION}:cloudtrail:*:${cdk.Aws.ACCOUNT_ID}:trail/*`,
                    },
                  },
                }),
                new iam.PolicyStatement({
                  sid: 'AllowCloudTrailAccess',
                  effect: iam.Effect.ALLOW,
                  principals: [new iam.ServicePrincipal('cloudtrail.amazonaws.com')],
                  actions: ['kms:DescribeKey'],
                  resources: ['*'],
                  conditions: {
                    StringEquals: { 'aws:SourceArn': trailArn },
                  },
                }),
              ]),
        ],
      }),
    });

    const bucket = new s3.Bucket(this, 'LogBucket', {
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const trail = new cloudtrail.Trail(this, 'Trail', {
      trailName,
      bucket,
      encryptionKey: key,
      isMultiRegionTrail: true,
      enableFileValidation: true,
      // 管理イベントは取得せず、S3のデータイベントのみを取得する
      managementEvents: cloudtrail.ReadWriteType.NONE,
    });

    // Trail L2 は managementEvents: NONE の場合、construct時点で最低1つの
    // event selector が必要というバリデーションを持つため、いったん logAllS3DataEvents()
    // で基本セレクタを満たしてからAdvanced Event Selectorsで上書きする。
    // includeLogBucketInDataEvents が false (通常運用) の場合、resources.ARN に
    // notStartsWith でログ配信先バケットを除外し、それ以外の全バケットを対象にする。
    // true にすると除外条件を外し、証跡自身のログ配信先バケットへの PutObject も
    // データイベントとして記録される無限ループを意図的に再現できる。
    trail.logAllS3DataEvents();
    const cfnTrail = trail.node.defaultChild as cloudtrail.CfnTrail;
    cfnTrail.eventSelectors = undefined;
    cfnTrail.advancedEventSelectors = [
      {
        name: 'S3データイベント',
        fieldSelectors: [
          { field: 'eventCategory', equalTo: ['Data'] },
          { field: 'resources.type', equalTo: ['AWS::S3::Object'] },
          ...(includeLogBucketInDataEvents
            ? []
            : [{ field: 'resources.ARN', notStartsWith: [`${bucket.bucketArn}/`] }]),
        ],
      },
    ];
  }
}
