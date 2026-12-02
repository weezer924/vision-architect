# Five services, one module. The ui is the only one behind the load balancer;
# it calls the other four, and each of those owns one store.

module "ui" {
  source             = "./modules/service"
  name               = "ui"
  image              = "public.ecr.aws/aws-containers/retail-store-sample-ui:1.0.0"
  desired_count      = 2
  cluster_arn        = aws_ecs_cluster.main.arn
  namespace_id       = aws_service_discovery_private_dns_namespace.main.id
  subnet_ids         = [aws_subnet.private_a.id, aws_subnet.private_c.id]
  security_group_id  = aws_security_group.services.id
  execution_role_arn = aws_iam_role.execution.arn
  log_group          = aws_cloudwatch_log_group.services.name
  target_group_arn   = aws_lb_target_group.ui.arn
  environment = {
    ASSETS_BUCKET      = aws_s3_bucket.assets.bucket
    ENDPOINTS_CATALOG  = "http://${module.catalog.hostname}:8080"
    ENDPOINTS_CARTS    = "http://${module.carts.hostname}:8080"
    ENDPOINTS_ORDERS   = "http://${module.orders.hostname}:8080"
    ENDPOINTS_CHECKOUT = "http://${module.checkout.hostname}:8080"
  }
}

module "catalog" {
  source             = "./modules/service"
  name               = "catalog"
  image              = "public.ecr.aws/aws-containers/retail-store-sample-catalog:1.0.0"
  desired_count      = 2
  cluster_arn        = aws_ecs_cluster.main.arn
  namespace_id       = aws_service_discovery_private_dns_namespace.main.id
  subnet_ids         = [aws_subnet.private_a.id, aws_subnet.private_c.id]
  security_group_id  = aws_security_group.services.id
  execution_role_arn = aws_iam_role.execution.arn
  log_group          = aws_cloudwatch_log_group.services.name
  environment = {
    DB_ENDPOINT = aws_rds_cluster.catalog.endpoint
    DB_NAME     = aws_rds_cluster.catalog.database_name
  }
}

module "carts" {
  source             = "./modules/service"
  name               = "carts"
  image              = "public.ecr.aws/aws-containers/retail-store-sample-cart:1.0.0"
  desired_count      = 2
  cluster_arn        = aws_ecs_cluster.main.arn
  namespace_id       = aws_service_discovery_private_dns_namespace.main.id
  subnet_ids         = [aws_subnet.private_a.id, aws_subnet.private_c.id]
  security_group_id  = aws_security_group.services.id
  execution_role_arn = aws_iam_role.execution.arn
  log_group          = aws_cloudwatch_log_group.services.name
  environment = {
    CARTS_DYNAMODB_TABLENAME = aws_dynamodb_table.carts.name
  }
}

module "orders" {
  source             = "./modules/service"
  name               = "orders"
  image              = "public.ecr.aws/aws-containers/retail-store-sample-orders:1.0.0"
  desired_count      = 2
  cluster_arn        = aws_ecs_cluster.main.arn
  namespace_id       = aws_service_discovery_private_dns_namespace.main.id
  subnet_ids         = [aws_subnet.private_a.id, aws_subnet.private_c.id]
  security_group_id  = aws_security_group.services.id
  execution_role_arn = aws_iam_role.execution.arn
  log_group          = aws_cloudwatch_log_group.services.name
  environment = {
    DB_ENDPOINT      = aws_rds_cluster.orders.endpoint
    DB_NAME          = aws_rds_cluster.orders.database_name
    ORDERS_QUEUE_URL = aws_sqs_queue.orders.url
  }
}

module "checkout" {
  source             = "./modules/service"
  name               = "checkout"
  image              = "public.ecr.aws/aws-containers/retail-store-sample-checkout:1.0.0"
  desired_count      = 2
  cluster_arn        = aws_ecs_cluster.main.arn
  namespace_id       = aws_service_discovery_private_dns_namespace.main.id
  subnet_ids         = [aws_subnet.private_a.id, aws_subnet.private_c.id]
  security_group_id  = aws_security_group.services.id
  execution_role_arn = aws_iam_role.execution.arn
  log_group          = aws_cloudwatch_log_group.services.name
  environment = {
    REDIS_CLUSTER    = aws_elasticache_cluster.checkout.cluster_id
    ENDPOINTS_ORDERS = "http://${module.orders.hostname}:8080"
  }
}
