# One store per service, each of a different kind.

resource "aws_db_subnet_group" "main" {
  name       = "store"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_c.id]
}

# catalog: Aurora MySQL
resource "aws_rds_cluster" "catalog" {
  cluster_identifier          = "store-catalog"
  engine                      = "aurora-mysql"
  engine_version              = "8.0.mysql_aurora.3.05.2"
  database_name               = "catalog"
  master_username             = "catalog"
  manage_master_user_password = true
  storage_encrypted           = true
  backup_retention_period     = 7
  db_subnet_group_name        = aws_db_subnet_group.main.name
  vpc_security_group_ids      = [aws_security_group.catalog_db.id]
  skip_final_snapshot         = true
}

resource "aws_rds_cluster_instance" "catalog" {
  identifier         = "store-catalog-1"
  cluster_identifier = aws_rds_cluster.catalog.id
  engine             = aws_rds_cluster.catalog.engine
  instance_class     = "db.t3.medium"
}

# orders: Aurora PostgreSQL, and a queue for order events
resource "aws_rds_cluster" "orders" {
  cluster_identifier          = "store-orders"
  engine                      = "aurora-postgresql"
  engine_version              = "16.4"
  database_name               = "orders"
  master_username             = "orders"
  manage_master_user_password = true
  storage_encrypted           = false
  backup_retention_period     = 7
  db_subnet_group_name        = aws_db_subnet_group.main.name
  vpc_security_group_ids      = [aws_security_group.orders_db.id]
  skip_final_snapshot         = true
}

resource "aws_rds_cluster_instance" "orders" {
  identifier         = "store-orders-1"
  cluster_identifier = aws_rds_cluster.orders.id
  engine             = aws_rds_cluster.orders.engine
  instance_class     = "db.r6g.large"
}

resource "aws_sqs_queue" "orders_dead_letter" {
  name = "store-orders-dead-letter"
}

resource "aws_sqs_queue" "orders" {
  name                       = "store-orders"
  visibility_timeout_seconds = 60
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.orders_dead_letter.arn
    maxReceiveCount     = 5
  })
}

# carts: DynamoDB
resource "aws_dynamodb_table" "carts" {
  name         = "store-carts"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "id"

  attribute {
    name = "id"
    type = "S"
  }
  attribute {
    name = "customerId"
    type = "S"
  }
  global_secondary_index {
    name            = "idx_global_customerId"
    hash_key        = "customerId"
    projection_type = "ALL"
  }
}

# checkout: Redis
resource "aws_elasticache_subnet_group" "main" {
  name       = "store"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_c.id]
}

resource "aws_elasticache_cluster" "checkout" {
  cluster_id         = "store-checkout"
  engine             = "redis"
  engine_version     = "7.1"
  node_type          = "cache.t3.micro"
  num_cache_nodes    = 1
  subnet_group_name  = aws_elasticache_subnet_group.main.name
  security_group_ids = [aws_security_group.checkout_cache.id]
}

# Product images, served through the ui service.
resource "aws_s3_bucket" "assets" {
  bucket = "store-example-assets"
}

resource "aws_s3_bucket" "data_1" {
  bucket = "store-example-data-1"
}
