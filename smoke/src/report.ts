// Turns a failed smoke run into a GitHub issue (or a comment on the one that is
// already open) and an optional Slack message. The smoke test runs after a PR
// has merged and deployed, so a red run alone is easy to miss: the issue keeps
// the failure on the board until someone fixes it and closes the issue.

export const ISSUE_LABEL = 'smoke-test-failure';

export interface Failure {
  title: string;
  error: string;
}

export interface RunInfo {
  repo: string; // owner/name
  trigger: string; // the workflow that ran the smoke test, e.g. "Deploy Backend"
  event: string; // push, schedule, workflow_dispatch
  sha: string;
  runUrl: string;
}

type Fetch = typeof fetch;

const ANSI = /\u001b\[[0-9;]*m/g;

interface JsonSpec {
  title: string;
  tests?: { results?: { status?: string; error?: { message?: string } }[]; status?: string }[];
}
interface JsonSuite {
  title: string;
  specs?: JsonSpec[];
  suites?: JsonSuite[];
}

/** Lists the failed tests in a Playwright JSON report (reporter "json"). */
export function failuresFromReport(report: unknown): Failure[] {
  const out: Failure[] = [];
  const walk = (suite: JsonSuite, path: string[]) => {
    const here = suite.title ? [...path, suite.title] : path;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        if (t.status !== 'unexpected') continue;
        const last = t.results?.[t.results.length - 1];
        const msg = (last?.error?.message ?? 'no error message').replace(ANSI, '');
        out.push({ title: [...here, spec.title].join(' › '), error: msg.split('\n').slice(0, 6).join('\n').slice(0, 600) });
      }
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const s of (report as { suites?: JsonSuite[] })?.suites ?? []) walk(s, []);
  return out;
}

function failureList(failures: Failure[]): string {
  if (failures.length === 0) {
    return 'The smoke test did not produce a test report (setup failed, or the run was cut short). See the run log.';
  }
  return failures.map((f) => `- **${f.title}**\n\n  \`\`\`\n${f.error.replace(/^/gm, '  ')}\n  \`\`\``).join('\n');
}

export function buildIssue(run: RunInfo, failures: Failure[]): { title: string; body: string } {
  return {
    title: `Production smoke test failed after ${run.trigger}`,
    body: [
      'The post-deploy smoke test against production failed. Production may be broken for users.',
      '',
      `- **Triggered by:** ${run.trigger} (\`${run.event}\`)`,
      `- **Commit:** ${run.sha}`,
      `- **Run:** ${run.runUrl} (screenshots and traces are in the run's \`smoke-output\` artifact)`,
      '',
      '## Failed checks',
      '',
      failureList(failures),
      '',
      '## What to do',
      '',
      '1. Open the run and its artifact to see what broke.',
      '2. Fix it in a PR that links this issue, or revert the change that caused it.',
      '3. After the fix deploys, confirm the smoke test passes (re-run `smoke.yml` by hand if needed), then close this issue.',
      '',
      `Later failures are added as comments here while this issue is open. See \`smoke/README.md\` and decision 0047.`,
    ].join('\n'),
  };
}

export function buildComment(run: RunInfo, failures: Failure[]): string {
  return [
    `The smoke test failed again after ${run.trigger} (\`${run.event}\`) on ${run.sha}.`,
    '',
    `Run: ${run.runUrl}`,
    '',
    failureList(failures),
  ].join('\n');
}

export function buildSlackMessage(run: RunInfo, failures: Failure[], issueUrl: string | null): { text: string } {
  const names = failures.length ? failures.map((f) => `• ${f.title}`).join('\n') : '• no test report (setup failed)';
  const issue = issueUrl ? `\nIssue: <${issueUrl}|${issueUrl}>` : '';
  return {
    text: `:rotating_light: FlowEbb production smoke test failed after *${run.trigger}* (${run.event}).\n${names}\nRun: <${run.runUrl}|view run>${issue}`,
  };
}

async function gh(fetchFn: Fetch, token: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetchFn(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function ok(res: Response, what: string): Promise<Record<string, unknown>> {
  if (!res.ok) throw new Error(`${what} failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as Record<string, unknown>;
}

/**
 * Opens an issue for a failed run, or comments on the open one, so repeated
 * failures (daily runs, several deploys) gather in one place. Returns the issue URL.
 */
export async function fileIssue(fetchFn: Fetch, token: string, run: RunInfo, failures: Failure[], assignee?: string): Promise<string> {
  const open = await ok(
    await gh(fetchFn, token, 'GET', `/repos/${run.repo}/issues?state=open&labels=${ISSUE_LABEL}&per_page=1`),
    'listing open smoke issues',
  );
  const existing = (open as unknown as { number: number; html_url: string }[])[0];
  if (existing) {
    await ok(
      await gh(fetchFn, token, 'POST', `/repos/${run.repo}/issues/${existing.number}/comments`, { body: buildComment(run, failures) }),
      'commenting on the smoke issue',
    );
    return existing.html_url;
  }
  // Create the label first. 422 means it already exists.
  const label = await gh(fetchFn, token, 'POST', `/repos/${run.repo}/labels`, {
    name: ISSUE_LABEL,
    color: 'd73a4a',
    description: 'The production smoke test failed',
  });
  if (!label.ok && label.status !== 422) await ok(label, 'creating the label');
  const { title, body } = buildIssue(run, failures);
  const created = await ok(
    await gh(fetchFn, token, 'POST', `/repos/${run.repo}/issues`, {
      title,
      body,
      labels: [ISSUE_LABEL],
      ...(assignee ? { assignees: [assignee] } : {}),
    }),
    'creating the smoke issue',
  );
  return String(created.html_url);
}

export function buildSlackTestMessage(run: RunInfo): { text: string } {
  return {
    text: `:white_check_mark: Test message from the FlowEbb smoke test (${run.trigger}). Slack alerts for production smoke failures are set up. No action needed.\nRun: <${run.runUrl}|view run>`,
  };
}

/**
 * Sends the Slack test message for a manual run with test_notification set.
 * Returns the line to log. Throws when the webhook is missing or rejects the
 * message, so the run goes red and the setup problem is visible.
 */
export async function sendSlackTest(fetchFn: Fetch, webhookUrl: string | undefined, run: RunInfo): Promise<string> {
  if (!webhookUrl) {
    throw new Error('SLACK_WEBHOOK_URL is not set. Add it as a repository secret (Settings > Secrets and variables > Actions).');
  }
  await notifySlack(fetchFn, webhookUrl, buildSlackTestMessage(run));
  return 'Slack test message sent. Check the channel the webhook posts to.';
}

export async function notifySlack(fetchFn: Fetch, webhookUrl: string, message: { text: string }): Promise<void> {
  const res = await fetchFn(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!res.ok) throw new Error(`Slack webhook failed: HTTP ${res.status}`);
}
