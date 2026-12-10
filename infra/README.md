# FlowEbb infrastructure

Terraform for every FlowEbb AWS resource: the GraphQL Lambda and API Gateway,
DynamoDB and S3 caches, the web app and landing page (S3 + CloudFront), DNS,
certificates, IAM, and the GitHub Actions OIDC role.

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
    ├── storage/          # web app bucket, station-list bucket, DynamoDB caches, CloudFront logs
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
small checks of the apex-redirect function and key `.tf` outputs.

**Never run `terraform apply` locally.** Merging a PR that touches `infra/**`
runs `.github/workflows/deploy-infra.yml`, which applies the prod root. A PR
that changes infrastructure makes the `infra-plan` check fail by design; the
owner reviews the plan and merges. See [`CLAUDE.md`](CLAUDE.md).

## State

Remote state lives in S3 bucket `flowebb-terraform-state-bucket` with lock table
`terraform-state-lock` (`us-east-1`). The bootstrap config was used once to
create them. Note that `bootstrap/main.tf` names its bucket
`flowebb-terraform-state`, not the bucket the prod backend uses; do not re-run
it without checking with the owner.

If a plan reports a stuck lock, ask the owner. Do not `force-unlock`.
