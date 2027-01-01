# Multiplayer: one Lambda (public URL) and one DynamoDB table.
# Small friend games stay inside the always-free quotas.

# table: key id (game code) + k ("meta" or "a#0000012" for action number 12); games expire after 7 days
resource "aws_dynamodb_table" "games" {
  name           = "${var.name}-games"
  billing_mode   = "PROVISIONED" # on-demand capacity is not in the always-free quota, provisioned is
  read_capacity  = 20 # always-free quota is 25 read + 25 write units in total
  write_capacity = 5
  hash_key       = "id"
  range_key      = "k"

  attribute {
    name = "id"
    type = "S"
  }
  attribute {
    name = "k"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }
}

# the Lambda code is the lambda/ folder (./prepare.sh copies the rules engine and the map into it)
data "archive_file" "lambda" {
  type        = "zip"
  source_dir  = "${path.module}/lambda"
  output_path = "${path.module}/.build/lambda.zip"
  excludes    = ["test.mjs", "server-locale.mjs", "store-memoria.mjs"]
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${var.name}-lambda"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.lambda.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

data "aws_iam_policy_document" "data" {
  statement {
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
    resources = [aws_dynamodb_table.games.arn]
  }
}

resource "aws_iam_role_policy" "data" {
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.data.json
}

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${var.name}-online"
  retention_in_days = 3
}

resource "aws_lambda_function" "online" {
  function_name    = "${var.name}-online"
  role             = aws_iam_role.lambda.arn
  runtime          = "nodejs20.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  memory_size      = 256
  timeout          = 10

  environment {
    variables = { TABLE_NAME = aws_dynamodb_table.games.name }
  }

  depends_on = [aws_cloudwatch_log_group.lambda, aws_iam_role_policy_attachment.logs]
}

# public URL (no API Gateway, no extra cost); open CORS because the site is on another domain (CloudFront)
resource "aws_lambda_function_url" "online" {
  function_name      = aws_lambda_function.online.function_name
  authorization_type = "NONE"

  cors {
    allow_origins = ["*"]
    allow_methods = ["POST"]
    allow_headers = ["content-type"]
    max_age       = 3600
  }
}

# AWS itself adds the "InvokeFunctionUrl" permission (statement FunctionURLAllowPublicAccess) when a NONE-auth function URL is created.
# Since 2025 the function also needs an explicit "InvokeFunction" permission for calls that arrive through the URL:
resource "aws_lambda_permission" "function_url_invoke_function" {
  statement_id             = "FunctionURLInvokeAllowPublicAccess"
  action                   = "lambda:InvokeFunction"
  function_name            = aws_lambda_function.online.function_name
  principal                = "*"
  invoked_via_function_url = true
}
