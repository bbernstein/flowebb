// Run by .github/workflows/smoke.yml when the smoke test fails:
//   node scripts/report-failure.ts
// Opens or updates the smoke-test-failure issue, then posts to Slack when
// SLACK_WEBHOOK_URL is set. Never prints the token or the webhook URL.
import { existsSync, readFileSync } from 'node:fs';
import { buildSlackMessage, failuresFromReport, fileIssue, notifySlack, type Failure, type RunInfo } from '../src/report.ts';

const env = process.env;
const outDir = env.OUT_DIR || 'smoke-output';
const reportPath = `${outDir}/results.json`;

let failures: Failure[] = [];
if (existsSync(reportPath)) {
  try {
    failures = failuresFromReport(JSON.parse(readFileSync(reportPath, 'utf8')));
  } catch (e) {
    console.error(`Could not read ${reportPath}: ${String(e)}`);
  }
}

const run: RunInfo = {
  repo: env.GITHUB_REPOSITORY || '',
  trigger: env.SMOKE_TRIGGER || env.GITHUB_WORKFLOW || 'a manual run',
  event: env.GITHUB_EVENT_NAME || 'unknown',
  sha: env.GITHUB_SHA || 'unknown',
  runUrl: `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
};

let exitCode = 0;
let issueUrl: string | null = null;
if (env.GITHUB_TOKEN && run.repo) {
  try {
    issueUrl = await fileIssue(fetch, env.GITHUB_TOKEN, run, failures, env.SMOKE_ISSUE_ASSIGNEE || undefined);
    console.log(`Smoke failure recorded in ${issueUrl}`);
  } catch (e) {
    console.error(`::error::Could not file the smoke issue: ${String(e)}`);
    exitCode = 1;
  }
} else {
  console.log('GITHUB_TOKEN or GITHUB_REPOSITORY is not set; not filing an issue.');
}

if (env.SLACK_WEBHOOK_URL) {
  try {
    await notifySlack(fetch, env.SLACK_WEBHOOK_URL, buildSlackMessage(run, failures, issueUrl));
    console.log('Slack notified.');
  } catch (e) {
    console.error(`::error::Could not notify Slack: ${String(e)}`);
    exitCode = 1;
  }
} else {
  console.log('::notice::SLACK_WEBHOOK_URL is not set; skipping the Slack message.');
}

process.exit(exitCode);
