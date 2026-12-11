// Run by .github/workflows/smoke.yml on a manual run with test_notification
// set: `node scripts/notify-test.ts`. Posts a test message to Slack through the
// same path a real failure uses. Never prints the webhook URL.
import { sendSlackTest, type RunInfo } from '../src/report.ts';

const env = process.env;
const run: RunInfo = {
  repo: env.GITHUB_REPOSITORY || '',
  trigger: env.GITHUB_WORKFLOW || 'a manual run',
  event: env.GITHUB_EVENT_NAME || 'unknown',
  sha: env.GITHUB_SHA || 'unknown',
  runUrl: `${env.GITHUB_SERVER_URL || 'https://github.com'}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
};

try {
  console.log(await sendSlackTest(fetch, env.SLACK_WEBHOOK_URL, run));
} catch (e) {
  console.error(`::error::${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
