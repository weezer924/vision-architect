/** What this tool knows about AWS resource types beyond what a plan says. Each entry cites AWS docs. */

type Doc = { text: string; doc: string };

const RDS_MODIFY = 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/USER_ModifyInstance.Settings.html';
const AURORA_MODIFY = 'https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Aurora.Modifying.html';
const RDS_ENCRYPT = 'https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Overview.Encryption.html';
const ECS_TASKDEF = 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/update-task-definition-console-v2.html';
const ECS_DEPLOY = 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/deployment-type-ecs.html';
const ELB_DNS = 'https://docs.aws.amazon.com/elasticloadbalancing/latest/application/application-load-balancers.html';
const S3_DELETE = 'https://docs.aws.amazon.com/AmazonS3/latest/userguide/delete-bucket.html';

/** Deleting or replacing these destroys data. */
export const STATEFUL: Record<string, Doc> = {
  aws_db_instance: { text: 'The database and its data are deleted. Encryption cannot be turned on in place: the supported path is snapshot, encrypted copy, restore.', doc: RDS_ENCRYPT },
  aws_rds_cluster: { text: 'The database cluster and its data are deleted. Encryption cannot be turned on in place: the supported path is snapshot, encrypted copy, restore.', doc: RDS_ENCRYPT },
  aws_s3_bucket: { text: 'The bucket is deleted. Objects in it are lost (the delete fails if the bucket is not empty and force_destroy is off).', doc: S3_DELETE },
  aws_dynamodb_table: { text: 'The table and its items are deleted.', doc: 'https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/WorkingWithTables.Basics.html' },
  aws_efs_file_system: { text: 'The file system and its files are deleted.', doc: 'https://docs.aws.amazon.com/efs/latest/ug/delete-efs-fs.html' },
  aws_ebs_volume: { text: 'The volume and its data are deleted.', doc: 'https://docs.aws.amazon.com/ebs/latest/userguide/ebs-deleting-volume.html' },
};

/** In-place updates that interrupt service. Keyed by resource type, then attribute. */
export const DISRUPTIVE_UPDATE: Record<string, Record<string, Doc>> = {
  aws_db_instance: {
    instance_class: { text: 'Changing the instance class causes an outage while the instance restarts (a failover if Multi-AZ).', doc: RDS_MODIFY },
    engine_version: { text: 'An engine version upgrade causes an outage.', doc: RDS_MODIFY },
    multi_az: { text: 'Converting to or from Multi-AZ can degrade performance while it runs.', doc: RDS_MODIFY },
  },
  aws_rds_cluster_instance: {
    instance_class: { text: 'Changing the instance class causes an outage while the instance restarts (a failover if the cluster has a replica).', doc: AURORA_MODIFY },
  },
};

/** Replacements that are routine and do not interrupt service by themselves. */
export const BENIGN_REPLACE: Record<string, Doc> = {
  aws_ecs_task_definition: { text: 'Task definitions are immutable: every change registers a new revision. The old revision is deregistered; running tasks keep running.', doc: ECS_TASKDEF },
};

/** Extra consequences of replacing a resource of this type. */
export const REPLACE_NOTE: Record<string, Doc> = {
  aws_lb: { text: 'A new load balancer gets a new DNS name; anything pointing at the old name stops working.', doc: ELB_DNS },
  aws_ecs_service: { text: 'The service is deleted before the new one starts: no tasks serve traffic in between.', doc: ECS_DEPLOY },
};

/** Consequences of an in-place update worth stating even though service continues. */
export const UPDATE_NOTE: Record<string, Record<string, Doc>> = {
  aws_ecs_service: {
    task_definition: { text: 'Starts a rolling deployment: new tasks start before old ones stop.', doc: ECS_DEPLOY },
  },
};

export const RDS_MAINTENANCE_WINDOW: Doc = {
  text: 'apply_immediately is not set: the change waits for the next maintenance window, so the outage happens then, not at apply time.',
  doc: RDS_MODIFY,
};
