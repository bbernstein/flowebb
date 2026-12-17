# 0047: Smoke-test production after every deploy and daily, and file an issue on failure

**Status:** Accepted

**Date:** 2026-12-11

## Context

Nothing checked the live system after a deploy. Each platform's CI tests its
own code, but not that the deployed API, web app and landing page work
together (CORS, CloudFront, DNS, the exact client queries). A hand-run browser
check after PR #46 showed the value of an automated one (#47).

The check runs after a PR has already merged and deployed, so a red run alone
is easy to miss: nobody is looking at the PR any more.

## Decision

- A Playwright test in `smoke/` checks the live API (with the firmware's and
  the web app's exact queries, and CORS), the web app on desktop and phone,
  and the landing page. It asserts shape and non-emptiness, never particular
  NOAA values.
- `.github/workflows/smoke.yml` is a reusable workflow. Each of
  `deploy-backend.yml`, `deploy-web.yml`, `deploy-www.yml` and
  `deploy-infra.yml` calls it as a final job after its deploy, so a failure
  turns that deploy run red and shows which deploy broke production. Infra
  deploys run it too, since CloudFront, DNS and API Gateway changes can break
  the live sites.
- It also runs daily (`schedule`, 13:17 UTC) and on demand.
- On failure it opens a GitHub issue labelled `smoke-test-failure`, assigned to
  the owner, or comments on the one already open, so the failure stays on the
  board until someone fixes it and closes the issue. It also posts to Slack
  through an incoming webhook in the `SLACK_WEBHOOK_URL` repository secret,
  when that secret is set.
- PR CI never hits production: `verify.yml`'s `smoke-check` job only
  type-checks and runs the offline unit tests.
- A failure does not roll back the deploy.

## Alternatives rejected

- One workflow triggered by `workflow_run` on the deploy workflows: fewer
  edits, but the failure shows on a separate run instead of on the deploy that
  caused it.
- Red run and GitHub's email only: easy to miss once the PR has merged.
- Automatic rollback: out of scope; a smoke failure can come from NOAA or a
  third party rather than the deploy.
- A new issue for every failure: daily runs would flood the tracker during a
  long outage, so later failures comment on the open issue.
- Running the smoke test on PRs: it would test production, not the PR.

## Platforms

backend / web / www / infra (CI only; no platform code changes).

## Source

Issue #47, with the owner's answers to its open questions: file an issue and
notify Slack on failure, include infra deploys, and run daily.
