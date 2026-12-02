variable "name" {}
variable "subnet_id" {}
variable "queue_arn" {}
variable "api_token" {}

resource "aws_ecs_task_definition" "this" {
  family = var.name
}

resource "aws_ecs_service" "this" {
  name            = var.name
  task_definition = aws_ecs_task_definition.this.arn
}

module "alarm_queue" {
  source = "../queue"
  name   = "${var.name}-alarms"
}

output "name" {
  value = var.name
}
