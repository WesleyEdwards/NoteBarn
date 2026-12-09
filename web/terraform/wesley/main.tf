terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.53.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.8.0"
    }
  }
  required_version = "~> 1.0"
}
terraform {
  backend "s3" {
    bucket = "wesleyed-terraform"
    key    = "notebarn/frontend/prod"
    region = "us-west-2"
  }
}

provider "aws" {
  region = "us-west-2"
}
provider "aws" {
  alias  = "acm"
  region = "us-east-1"
}

module "web" {
  source = "github.com/lightningkite/terraform-static-site.git?ref=1.3.0"
  providers = {
    aws     = aws
    aws.acm = aws.acm
  }
  deployment_name  = "prod"
  dist_folder      = "../../dist"
  domain_name      = "notebarn.wesleyed.com"
  domain_name_zone = "wesleyed.com"
  react_mode       = true
  lambda_function_associations = {
    "origin-response" = aws_lambda_function.og_tags.qualified_arn
  }
}

data "archive_file" "og_tags" {
  type        = "zip"
  source_dir  = "og-tags"
  output_path = "og-tags.zip"
}

resource "aws_iam_role" "og_tags" {
  name_prefix = "lambda_edge_execution_role"
  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [{
      Effect    = "Allow",
      Principal = { Service = ["lambda.amazonaws.com", "edgelambda.amazonaws.com"] },
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "og_tags" {
  role       = aws_iam_role.og_tags.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_lambda_function" "og_tags" {
  provider         = aws.acm
  function_name    = "prod-AddOGTags"
  role             = aws_iam_role.og_tags.arn
  handler          = "index.handler"
  runtime          = "nodejs22.x"
  filename         = data.archive_file.og_tags.output_path
  source_code_hash = data.archive_file.og_tags.output_base64sha256
  timeout          = 5
  publish          = true
}

# Claude: these were created by terraform-static-site before 1.3.0; delete the moved blocks after one apply.
moved {
  from = module.web.aws_iam_role.lambda_edge_role[0]
  to   = aws_iam_role.og_tags
}
moved {
  from = module.web.aws_iam_role_policy_attachment.lambda_basic_execution[0]
  to   = aws_iam_role_policy_attachment.og_tags
}
moved {
  from = module.web.aws_lambda_function.edge_lambda[0]
  to   = aws_lambda_function.og_tags
}