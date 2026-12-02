terraform {
  backend "remote" {
    organization = "example"
    workspaces {
      name = "example-app"
    }
  }
}

data "terraform_remote_state" "network" {
  backend = "remote"
  config = {
    organization = "example"
    workspaces = {
      name = "example-network"
    }
  }
}

locals {
  network = data.terraform_remote_state.network.outputs
}

module "api" {
  source    = "../../modules/service"
  name      = "api"
  subnet_id = local.network.subnet_id
  queue_arn = module.jobs.arn
  api_token = "not-a-real-token"
}

module "jobs" {
  source = "../../modules/queue"
  name   = "jobs"
}

resource "aws_cloudwatch_log_group" "api" {
  name = "/app/${module.api.name}"
}
