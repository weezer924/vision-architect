import type { Edge, Graph, ResourceNode } from './types';

/** The areas of an architecture diagram, in reading order. */
export const TIERS = [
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

/**
 * The resource types that get a place on the diagram. Every other type (roles, rules, log groups,
 * attachments) is supporting detail and is left out.
 * Order matters: a module is linked through the first of these that it contains.
 */
const SERVICES: [type: string, tier: Tier, label: string][] = [
  ['aws_ecs_service', 'compute', 'ECS service'],
  ['aws_lambda_function', 'compute', 'Lambda function'],
  ['aws_instance', 'compute', 'EC2 instance'],
  ['aws_autoscaling_group', 'compute', 'EC2 Auto Scaling group'],
  ['aws_eks_cluster', 'compute', 'EKS cluster'],
  ['aws_ecs_cluster', 'compute', 'ECS cluster'],
  ['aws_db_instance', 'data', 'RDS database'],
  ['aws_rds_cluster', 'data', 'Aurora cluster'],
  ['aws_dynamodb_table', 'data', 'DynamoDB table'],
  ['aws_elasticache_cluster', 'data', 'ElastiCache cluster'],
  ['aws_elasticache_replication_group', 'data', 'ElastiCache cluster'],
  ['aws_opensearch_domain', 'data', 'OpenSearch domain'],
  ['aws_redshift_cluster', 'data', 'Redshift cluster'],
  ['aws_athena_database', 'data', 'Athena database'],
  ['aws_msk_cluster', 'messaging', 'Kafka cluster (MSK)'],
  ['aws_mskconnect_connector', 'messaging', 'Kafka connector'],
  ['aws_kinesis_stream', 'messaging', 'Kinesis stream'],
  ['aws_kinesis_firehose_delivery_stream', 'messaging', 'Firehose delivery stream'],
  ['aws_sqs_queue', 'messaging', 'SQS queue'],
  ['aws_sns_topic', 'messaging', 'SNS topic'],
  ['aws_cloudwatch_event_rule', 'messaging', 'Event / schedule rule'],
  ['aws_cloudfront_distribution', 'edge', 'CloudFront distribution'],
  ['aws_lb', 'edge', 'Load balancer'],
  ['aws_alb', 'edge', 'Load balancer'],
  ['aws_api_gateway_rest_api', 'edge', 'API Gateway'],
  ['aws_apigatewayv2_api', 'edge', 'API Gateway'],
  ['aws_wafv2_web_acl', 'edge', 'Web firewall (WAF)'],
  ['aws_route53_zone', 'edge', 'Route 53 zone'],
  ['cloudflare_zone', 'edge', 'Cloudflare zone'],
  ['cloudflare_record', 'edge', 'Cloudflare DNS record'],
  ['aws_s3_bucket', 'storage', 'S3 bucket'],
  ['aws_efs_file_system', 'storage', 'EFS file system'],
  ['aws_ecr_repository', 'delivery', 'ECR image repository'],
  ['aws_codepipeline', 'delivery', 'CodePipeline'],
  ['aws_codebuild_project', 'delivery', 'CodeBuild project'],
  ['aws_codedeploy_app', 'delivery', 'CodeDeploy application'],
  ['aws_cognito_user_pool', 'security', 'Cognito user pool'],
  ['aws_kms_key', 'security', 'KMS key'],
  ['aws_secretsmanager_secret', 'security', 'Secrets Manager secret'],
  ['aws_vpc', 'network', 'VPC'],
  ['aws_default_vpc', 'network', 'VPC'],
  ['aws_subnet', 'network', 'Subnet'],
  ['aws_nat_gateway', 'network', 'NAT gateway'],
  ['aws_internet_gateway', 'network', 'Internet gateway'],
  ['aws_vpc_endpoint', 'network', 'VPC endpoint'],
];
const RANK = new Map(SERVICES.map(([type], i) => [type, i]));

/** "module.a.module.b.aws_s3_bucket.logs" -> "aws_s3_bucket" */
const typeOf = (member: string) => member.replace(/^(module\.[^.]+\.)+/, '').split('.')[0];

/**
 * The same resources drawn as an architecture: modules opened up, supporting resources left out,
 * what remains merged into one card per kind of service and sorted into tiers.
 * `hidden` is how many resources were left out.
 */
export function architecture(graph: Graph, workspace?: string): Graph & { hidden: number } {
  const cards = new Map<string, ResourceNode & { rank: number }>();
  const lead = new Map<string, string>();
  let hidden = 0;

  for (const n of graph.nodes) {
    if (n.kind === 'workspace' || (workspace && n.parent !== workspace)) continue;
    const [path, local] = n.address.includes('::') ? n.address.split('::') : [undefined, n.address];
    const where = !workspace && path ? `${path} › ` : '';
    const members = n.kind === 'module' ? (n.contents ?? []).map((c) => [typeOf(c), `${where}${local}.${c}`]) : [[n.type, where + local]];
    let best = Infinity;
    for (const [type, name] of members) {
      const rank = RANK.get(type);
      if (rank === undefined) {
        hidden++;
        continue;
      }
      const [, tier, label] = SERVICES[rank];
      const id = `service:${label}`;
      const card = cards.get(id) ?? { address: id, type, name: label, kind: 'service' as const, contents: [], attrs: {}, editable: {}, parent: `tier:${tier}`, rank };
      card.contents!.push(name);
      cards.set(id, card);
      if (rank < best) {
        best = rank;
        lead.set(n.address, id);
      }
    }
  }

  const links = new Map<string, Edge>();
  for (const e of graph.edges) {
    const from = lead.get(e.from);
    const to = lead.get(e.to);
    if (!from || !to || from === to) continue;
    const key = `${from}->${to}`;
    links.set(key, { from, to, count: (links.get(key)?.count ?? 0) + 1 });
  }

  const used = [...cards.values()].sort((a, b) => a.rank - b.rank).map(({ rank, ...card }) => card);
  const tiers: ResourceNode[] = TIERS.filter(([id]) => used.some((c) => c.parent === `tier:${id}`)).map(([id, label]) => ({
    address: `tier:${id}`,
    type: 'tier',
    name: label,
    kind: 'tier',
    attrs: {},
    editable: {},
  }));
  return { nodes: [...tiers, ...used], edges: [...links.values()], hidden };
}
