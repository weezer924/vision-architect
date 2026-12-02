/**
 * Rough monthly cost of a resource from its attributes.
 * Prices are approximate us-east-1 on-demand list prices in USD, typed in by hand and not
 * checked against current AWS pricing. Good for "about how much more", not for a bill.
 */
const HOURS = 730;

const RDS_HOURLY: Record<string, number> = {
  'db.t3.micro': 0.018, 'db.t3.small': 0.036, 'db.t3.medium': 0.072, 'db.t3.large': 0.145,
  'db.t4g.micro': 0.016, 'db.t4g.small': 0.032, 'db.t4g.medium': 0.065, 'db.t4g.large': 0.129,
  'db.m6g.large': 0.159, 'db.m6g.xlarge': 0.318,
  'db.r6g.large': 0.225, 'db.r6g.xlarge': 0.45, 'db.r6g.2xlarge': 0.9,
};
const AURORA_HOURLY: Record<string, number> = {
  'db.t3.medium': 0.082, 'db.t4g.medium': 0.073, 'db.r6g.large': 0.26, 'db.r6g.xlarge': 0.519, 'db.r6g.2xlarge': 1.038,
};
const RDS_GP_GB_MONTH = 0.115;
const FARGATE_VCPU_HOUR = 0.04048;
const FARGATE_GB_HOUR = 0.004445;
const ALB_HOUR = 0.0225;
const NAT_HOUR = 0.045;

/** Resource types AWS does not charge for by themselves. */
const FREE = new Set([
  'aws_vpc', 'aws_subnet', 'aws_route_table', 'aws_route_table_association', 'aws_internet_gateway', 'aws_security_group',
  'aws_iam_role', 'aws_iam_role_policy', 'aws_iam_policy', 'aws_s3_bucket_policy', 'aws_db_subnet_group',
  'aws_ecs_cluster', 'aws_ecs_task_definition', 'aws_lb_listener', 'aws_lb_target_group',
  'aws_service_discovery_private_dns_namespace', 'aws_service_discovery_service', 'aws_elasticache_subnet_group', 'aws_iam_role_policy_attachment',
]);

type Values = Record<string, unknown> | null | undefined;

/** Monthly USD, or undefined when this tool has no price for the resource. */
export function monthlyCost(type: string, v: Values, lookup: (address: string) => Values = () => undefined): number | undefined {
  if (!v || FREE.has(type)) return 0;
  switch (type) {
    case 'aws_db_instance': {
      const hourly = RDS_HOURLY[String(v.instance_class)];
      if (hourly === undefined) return undefined;
      const az = v.multi_az === true ? 2 : 1;
      return round((hourly * HOURS + num(v.allocated_storage) * RDS_GP_GB_MONTH) * az);
    }
    case 'aws_rds_cluster_instance': {
      const hourly = AURORA_HOURLY[String(v.instance_class)];
      return hourly === undefined ? undefined : round(hourly * HOURS);
    }
    case 'aws_lb':
      return round(ALB_HOUR * HOURS);
    case 'aws_nat_gateway':
      return round(NAT_HOUR * HOURS);
    case 'aws_ecs_service': {
      if (v.launch_type !== 'FARGATE') return undefined;
      const family = String(v.task_definition ?? '').split('/').pop()?.split(':')[0];
      const task = lookup(`aws_ecs_task_definition.${family}`) ?? findTask(lookup, family);
      if (!task) return undefined;
      const perTask = (num(task.cpu) / 1024) * FARGATE_VCPU_HOUR + (num(task.memory) / 1024) * FARGATE_GB_HOUR;
      return round(perTask * HOURS * num(v.desired_count));
    }
    default:
      return undefined;
  }
}

function findTask(lookup: (a: string) => Values, family: string | undefined): Values {
  return family ? lookup(`family:${family}`) : undefined;
}
function num(x: unknown): number {
  const n = Number(x);
  return Number.isFinite(n) ? n : 0;
}
function round(n: number): number {
  return Math.round(n * 100) / 100;
}
