resource "aws_db_subnet_group" "main" {
  name       = "webapp"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_c.id]
}

resource "aws_db_instance" "main" {
  identifier                  = "webapp"
  engine                      = "postgres"
  engine_version              = "16.4"
  instance_class              = "db.t3.medium"
  allocated_storage           = 50
  storage_encrypted           = false
  multi_az                    = false
  db_name                     = "webapp"
  username                    = "webapp"
  manage_master_user_password = true
  db_subnet_group_name        = aws_db_subnet_group.main.name
  vpc_security_group_ids      = [aws_security_group.db.id]
  skip_final_snapshot         = true
}

resource "aws_s3_bucket" "uploads" {
  bucket = "webapp-example-uploads"
}
