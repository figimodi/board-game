variable "name" {
  type        = string
  default     = "valsesia-board-game"
  description = "Prefix of every resource name"
}

variable "region" {
  type        = string
  default     = "eu-south-1" # Milan; CloudFront and Budgets are global
  description = "AWS region for S3, Lambda and DynamoDB"
}

variable "alert_email" {
  type        = string
  description = "Email that receives the cost alert"
}

variable "budget_threshold_usd" {
  type        = string
  default     = "2"
  description = "Monthly spend (USD) used for the cost alert"
}

variable "extra_tags" {
  type        = map(string)
  default     = {}
  description = "Additional tags for every resource"
}
