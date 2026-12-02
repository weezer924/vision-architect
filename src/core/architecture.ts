import type { Edge, Graph, ResourceNode } from './types';

/** Kinds of service, used to keep similar cards next to each other. */
const TIERS = [
  ['edge', 'Edge & DNS'],
  ['compute', 'Compute'],
  ['data', 'Databases & caches'],
  ['storage', 'Storage'],
  ['messaging', 'Messaging & streaming'],
  ['delivery', 'Build & deploy'],
  ['security', 'Identity & keys'],
  ['network', 'Network'],
] as const;
type Tier = (typeof TIERS)[number][0];

/** The boxes a card can sit in. `vpc` is drawn inside `aws`. */
type Where = 'outside' | 'aws' | 'vpc';
const VPC_NOTE = 'Placed here by resource type: these services run inside a VPC. Which VPC or subnet each one uses is not read from the configuration.';
/** Shown as the VPC box itself, so neither a card nor counted as left out. */
const BOUNDARY_TYPES = new Set(['aws_vpc', 'aws_default_vpc', 'aws_subnet', 'aws_default_subnet']);

/**
 * The resource types that get a place on the diagram, the box each is drawn in, and its icon in the
 * `aws-icons` package. Every other type (roles, rules, log groups, attachments) is supporting detail
 * and is left out.
 * Order matters: a module is linked through the first of these that it contains.
 */
export const SERVICES: [type: string, tier: Tier, label: string, where: Where, icon?: string][] = [
  ['aws_ecs_service', 'compute', 'ECS service', 'vpc', 'architecture-service/AmazonElasticContainerService'],
  ['aws_lambda_function', 'compute', 'Lambda function', 'aws', 'architecture-service/AWSLambda'],
  ['aws_instance', 'compute', 'EC2 instance', 'vpc', 'architecture-service/AmazonEC2'],
  ['aws_autoscaling_group', 'compute', 'EC2 Auto Scaling group', 'vpc', 'architecture-service/AmazonEC2AutoScaling'],
  ['aws_eks_cluster', 'compute', 'EKS cluster', 'vpc', 'architecture-service/AmazonElasticKubernetesService'],
  ['aws_ecs_cluster', 'compute', 'ECS cluster', 'vpc', 'architecture-service/AmazonElasticContainerService'],
  ['aws_db_instance', 'data', 'RDS database', 'vpc', 'architecture-service/AmazonRDS'],
  ['aws_rds_cluster', 'data', 'Aurora cluster', 'vpc', 'architecture-service/AmazonAurora'],
  ['aws_dynamodb_table', 'data', 'DynamoDB table', 'aws', 'architecture-service/AmazonDynamoDB'],
  ['aws_elasticache_cluster', 'data', 'ElastiCache cluster', 'vpc', 'architecture-service/AmazonElastiCache'],
  ['aws_elasticache_replication_group', 'data', 'ElastiCache cluster', 'vpc', 'architecture-service/AmazonElastiCache'],
  ['aws_opensearch_domain', 'data', 'OpenSearch domain', 'vpc', 'architecture-service/AmazonOpenSearchService'],
  ['aws_redshift_cluster', 'data', 'Redshift cluster', 'vpc', 'architecture-service/AmazonRedshift'],
  ['aws_athena_database', 'data', 'Athena database', 'aws', 'architecture-service/AmazonAthena'],
  ['aws_msk_cluster', 'messaging', 'Kafka cluster (MSK)', 'vpc', 'architecture-service/AmazonManagedStreamingforApacheKafka'],
  ['aws_mskconnect_connector', 'messaging', 'Kafka connector', 'vpc', 'resource/AmazonMSKAmazonMSKConnect'],
  ['aws_kinesis_stream', 'messaging', 'Kinesis stream', 'aws', 'architecture-service/AmazonKinesisDataStreams'],
  ['aws_kinesis_firehose_delivery_stream', 'messaging', 'Firehose delivery stream', 'aws', 'architecture-service/AmazonDataFirehose'],
  ['aws_sqs_queue', 'messaging', 'SQS queue', 'aws', 'architecture-service/AmazonSimpleQueueService'],
  ['aws_sns_topic', 'messaging', 'SNS topic', 'aws', 'architecture-service/AmazonSimpleNotificationService'],
  ['aws_cloudwatch_event_rule', 'messaging', 'Event / schedule rule', 'aws', 'architecture-service/AmazonEventBridge'],
  ['aws_cloudfront_distribution', 'edge', 'CloudFront distribution', 'aws', 'architecture-service/AmazonCloudFront'],
  ['aws_lb', 'edge', 'Load balancer', 'vpc', 'architecture-service/ElasticLoadBalancing'],
  ['aws_alb', 'edge', 'Load balancer', 'vpc', 'architecture-service/ElasticLoadBalancing'],
  ['aws_api_gateway_rest_api', 'edge', 'API Gateway', 'aws', 'architecture-service/AmazonAPIGateway'],
  ['aws_apigatewayv2_api', 'edge', 'API Gateway', 'aws', 'architecture-service/AmazonAPIGateway'],
  ['aws_wafv2_web_acl', 'edge', 'Web firewall (WAF)', 'aws', 'architecture-service/AWSWAF'],
  ['aws_route53_zone', 'edge', 'Route 53 zone', 'aws', 'architecture-service/AmazonRoute53'],
  ['cloudflare_zone', 'edge', 'Cloudflare zone', 'outside'],
  ['cloudflare_record', 'edge', 'Cloudflare DNS record', 'outside'],
  ['aws_s3_bucket', 'storage', 'S3 bucket', 'aws', 'architecture-service/AmazonSimpleStorageService'],
  ['aws_efs_file_system', 'storage', 'EFS file system', 'vpc', 'architecture-service/AmazonEFS'],
  ['aws_ecr_repository', 'delivery', 'ECR image repository', 'aws', 'architecture-service/AmazonElasticContainerRegistry'],
  ['aws_codepipeline', 'delivery', 'CodePipeline', 'aws', 'architecture-service/AWSCodePipeline'],
  ['aws_codebuild_project', 'delivery', 'CodeBuild project', 'aws', 'architecture-service/AWSCodeBuild'],
  ['aws_codedeploy_app', 'delivery', 'CodeDeploy application', 'aws', 'architecture-service/AWSCodeDeploy'],
  ['aws_cognito_user_pool', 'security', 'Cognito user pool', 'aws', 'architecture-service/AmazonCognito'],
  ['aws_kms_key', 'security', 'KMS key', 'aws', 'architecture-service/AWSKeyManagementService'],
  ['aws_secretsmanager_secret', 'security', 'Secrets Manager secret', 'aws', 'architecture-service/AWSSecretsManager'],
  ['aws_nat_gateway', 'network', 'NAT gateway', 'vpc', 'resource/AmazonVPCNATGateway'],
  ['aws_internet_gateway', 'network', 'Internet gateway', 'vpc', 'resource/AmazonVPCInternetGateway'],
  ['aws_vpc_endpoint', 'network', 'VPC endpoint', 'vpc', 'resource/AmazonVPCEndpoints'],
];
const RANK = new Map(SERVICES.map(([type], i) => [type, i]));

/** "module.a.module.b.aws_s3_bucket.logs" -> "aws_s3_bucket" */
const typeOf = (member: string) => member.replace(/^(module\.[^.]+\.)+/, '').split('.')[0];

/**
 * The same resources drawn as an architecture: modules opened up, supporting resources left out,
 * what remains merged into one card per kind of service and placed inside the boundary it belongs to.
 * With several workspaces each gets its own box, so two environments are never merged into one card.
 * `hidden` is how many resources were left out.
 */
export function architecture(graph: Graph, workspace?: string): Graph & { hidden: number } {
  const cards = new Map<string, ResourceNode & { rank: number; ws?: string }>();
  const boxes = new Map<string, ResourceNode>();
  const lead = new Map<string, string>();
  let hidden = 0;

  const box = (address: string, name: string, parent?: string, note?: string) => {
    if (!boxes.has(address)) boxes.set(address, { address, type: 'boundary', name, kind: 'boundary', attrs: note ? { placement: note } : {}, editable: {}, parent });
    return address;
  };
  /** The box a card goes in, creating it and the boxes around it. */
  const place = (where: Where, ws?: string): string => {
    if (where === 'outside') return box('boundary:outside', 'Outside AWS');
    const aws = box('boundary:aws', 'AWS Cloud');
    const home = ws ? box(`boundary:ws:${ws}`, ws, aws) : aws;
    return where === 'vpc' ? box(ws ? `boundary:vpc:${ws}` : 'boundary:vpc', 'In a VPC', home, VPC_NOTE) : home;
  };

  for (const n of graph.nodes) {
    if (n.kind === 'workspace' || (workspace && n.parent !== workspace)) continue;
    const [path, local] = n.address.includes('::') ? n.address.split('::') : [undefined, n.address];
    const ws = workspace ? undefined : path;
    const members = n.kind === 'module' ? (n.contents ?? []).map((c) => [typeOf(c), `${local}.${c}`]) : [[n.type, local]];
    let best = Infinity;
    for (const [type, name] of members) {
      const rank = RANK.get(type);
      if (BOUNDARY_TYPES.has(type)) {
        place('vpc', ws); // the network itself: drawn as the box, not as a card
        continue;
      }
      if (rank === undefined) {
        hidden++;
        continue;
      }
      const [, , label, where, icon] = SERVICES[rank];
      const id = `service:${where === 'outside' ? '' : (ws ?? '')}:${label}`;
      const card = cards.get(id) ?? { address: id, type, name: label, kind: 'service' as const, contents: [], attrs: {}, editable: {}, icon, parent: place(where, ws), rank, ws: where === 'outside' ? undefined : ws };
      card.contents!.push(ws && where === 'outside' ? `${ws} › ${name}` : name);
      cards.set(id, card);
      if (rank < best) {
        best = rank;
        lead.set(n.address, id);
      }
    }
  }

  // With several workspaces, a link that leaves a workspace is drawn between the boxes, not the cards.
  const several = [...boxes.keys()].some((b) => b.startsWith('boundary:ws:'));
  const unit = (id: string) => {
    if (boxes.has(id)) return id;
    const card = cards.get(id)!;
    return card.ws ? `boundary:ws:${card.ws}` : card.parent!;
  };
  const links = new Map<string, Edge>();
  for (const e of graph.edges) {
    let from = lead.get(e.from);
    let to = lead.get(e.to) ?? (e.to.startsWith('workspace:') ? `boundary:ws:${e.to.slice('workspace:'.length)}` : undefined);
    if (!from || !to || !(cards.has(to) || boxes.has(to))) continue;
    if (several && unit(from) !== unit(to)) [from, to] = [unit(from), unit(to)];
    if (from === to || boxes.has(to) !== boxes.has(from)) continue;
    const key = `${from}->${to}`;
    links.set(key, { from, to, count: (links.get(key)?.count ?? 0) + 1 });
  }

  const tierOrder = (c: { rank: number }) => TIERS.findIndex(([id]) => id === SERVICES[c.rank][1]);
  const used = [...cards.values()].sort((a, b) => tierOrder(a) - tierOrder(b) || a.rank - b.rank).map(({ rank, ws, ...card }) => card);
  return { nodes: [...boxes.values(), ...used], edges: [...links.values()], hidden };
}
