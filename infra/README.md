# FlowEbb infrastructure

Terraform for every FlowEbb AWS resource: the GraphQL Lambda and API Gateway,
DynamoDB and S3 caches, the gauge settings table, the web app and landing page
(S3 + CloudFront), DNS, certificates, IAM, and the GitHub Actions OIDC role.

Rules for contributors and agents are in [`CLAUDE.md`](CLAUDE.md). Read it
before changing anything here.

## Layout

```
terraform/
├── bootstrap/            # one-time: state bucket and lock table
├── environments/
│   └── prod/             # the only root module that CI plans and applies
├── global/
│   └── route53/          # hosted zone
└── modules/
    ├── base_networking/  # ACM certificate and its DNS validation
    ├── compute/          # Lambda (flowebb-graphql-prod), API Gateway, logs, alarms
    ├── edge_networking/  # CloudFront for the web app (app.flowebb.com), app/API DNS records
    ├── github_actions/   # GitHub OIDC provider and role flowebb-github-actions-prod
    ├── iam/              # Lambda execution role and policies
    ├── lambda_build/     # Lambda build configuration
    ├── storage/          # web app bucket, station-list bucket, DynamoDB caches and gauge settings, CloudFront logs
    └── www_site/         # landing page (www.flowebb.com): bucket, CloudFront, apex redirect, DNS
```

## Prerequisites

- Terraform 1.5.0 (the version CI pins) and tflint v0.44.1
- AWS credentials, for `plan` only
- A local `terraform/environments/prod/terraform.tfvars`, copied from
  `terraform.tfvars.example` (gitignored)

## Working on infra

```bash
cd terraform
terraform fmt -check -recursive
tflint --init && tflint --recursive

cd environments/prod
terraform init
terraform plan        # read-only
```

From the repo root, `node --test 'infra/terraform/**/*.test.mjs'` runs the
small checks of the apex-redirect function and the text of key `.tf` files.

**Never run `terraform apply` locally.** Merging a PR that touches `infra/**`
runs `.github/workflows/deploy-infra.yml`, which applies the prod root. A PR
that changes infrastructure makes the `infra-plan` check fail by design; the
owner reviews the plan and merges. See [`CLAUDE.md`](CLAUDE.md).

## State

Remote state lives in S3 bucket `flowebb-terraform-state-bucket` with lock table
`terraform-state-lock` (`us-east-1`). `bootstrap/` defines that bucket and
table. Both already exist, so bootstrap is only for recreating state storage
in a fresh account; do not run it without checking with the owner. An empty
bucket named `flowebb-terraform-state` is a leftover from an older bootstrap
name and is not used.

If a plan reports a stuck lock, ask the owner. Do not `force-unlock`.
