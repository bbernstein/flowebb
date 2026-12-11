import { expect, test } from '@playwright/test';
import {
  buildComment,
  buildIssue,
  buildSlackMessage,
  buildSlackTestMessage,
  failuresFromReport,
  fileIssue,
  ISSUE_LABEL,
  notifySlack,
  sendSlackTest,
  type RunInfo,
} from '../../src/report.ts';

const run: RunInfo = {
  repo: 'owner/repo',
  trigger: 'Deploy Backend',
  event: 'push',
  sha: 'abc123',
  runUrl: 'https://github.com/owner/repo/actions/runs/1',
};

const report = {
  suites: [
    {
      title: 'app.spec.ts',
      specs: [],
      suites: [
        {
          title: 'Web app',
          specs: [
            {
              title: 'desktop',
              tests: [
                {
                  status: 'unexpected',
                  results: [{ error: { message: 'first try' } }, { error: { message: '\u001b[31mExpected\u001b[39m 1\nline2' } }],
                },
              ],
            },
            { title: 'flaky one', tests: [{ status: 'flaky', results: [] }] },
            { title: 'ok', tests: [{ status: 'expected', results: [] }] },
          ],
        },
      ],
    },
    { title: 'api.spec.ts', specs: [{ title: 'no message', tests: [{ status: 'unexpected', results: [] }] }] },
  ],
};

test('failuresFromReport lists only failed tests, with the last error and no ANSI codes', () => {
  expect(failuresFromReport(report)).toEqual([
    { title: 'app.spec.ts › Web app › desktop', error: 'Expected 1\nline2' },
    { title: 'api.spec.ts › no message', error: 'no error message' },
  ]);
  expect(failuresFromReport(null)).toEqual([]);
  expect(failuresFromReport({})).toEqual([]);
});

test('buildIssue names the trigger, commit, run and failures', () => {
  const { title, body } = buildIssue(run, [{ title: 'T1', error: 'E1' }]);
  expect(title).toBe('Production smoke test failed after Deploy Backend');
  expect(body).toContain('abc123');
  expect(body).toContain(run.runUrl);
  expect(body).toContain('**T1**');
  expect(body).toContain('E1');
});

test('buildIssue and buildComment explain a missing report', () => {
  expect(buildIssue(run, []).body).toContain('did not produce a test report');
  expect(buildComment(run, [])).toContain('did not produce a test report');
  expect(buildComment(run, [{ title: 'T1', error: 'E1' }])).toContain('failed again after Deploy Backend');
});

test('buildSlackMessage links the run and the issue', () => {
  const m = buildSlackMessage(run, [{ title: 'T1', error: 'E1' }], 'https://github.com/owner/repo/issues/9');
  expect(m.text).toContain('Deploy Backend');
  expect(m.text).toContain('• T1');
  expect(m.text).toContain('issues/9');
  expect(buildSlackMessage(run, [], null).text).not.toContain('Issue:');
  expect(buildSlackMessage(run, [], null).text).toContain('no test report');
});

type Call = { url: string; method: string; body?: Record<string, unknown> };

function fakeFetch(responses: { status: number; json?: unknown }[]) {
  const calls: Call[] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = responses.shift()!;
    return new Response(JSON.stringify(r.json ?? {}), { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('fileIssue comments on the open smoke issue instead of opening another', async () => {
  const { fn, calls } = fakeFetch([
    { status: 200, json: [{ number: 7, html_url: 'https://github.com/owner/repo/issues/7' }] },
    { status: 201, json: {} },
  ]);
  const url = await fileIssue(fn, 'tok', run, []);
  expect(url).toBe('https://github.com/owner/repo/issues/7');
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    `GET https://api.github.com/repos/owner/repo/issues?state=open&labels=${ISSUE_LABEL}&per_page=1`,
    'POST https://api.github.com/repos/owner/repo/issues/7/comments',
  ]);
});

test('fileIssue creates the label (tolerating 422) and a labelled, assigned issue', async () => {
  const { fn, calls } = fakeFetch([
    { status: 200, json: [] },
    { status: 422, json: {} },
    { status: 201, json: { html_url: 'https://github.com/owner/repo/issues/8' } },
  ]);
  const url = await fileIssue(fn, 'tok', run, [{ title: 'T', error: 'E' }], 'owner');
  expect(url).toBe('https://github.com/owner/repo/issues/8');
  expect(calls[1].url).toBe('https://api.github.com/repos/owner/repo/labels');
  expect(calls[2].body).toMatchObject({ labels: [ISSUE_LABEL], assignees: ['owner'] });
});

test('fileIssue omits assignees when none is given', async () => {
  const { fn, calls } = fakeFetch([{ status: 200, json: [] }, { status: 201 }, { status: 201, json: { html_url: 'u' } }]);
  await fileIssue(fn, 'tok', run, []);
  expect(calls[2].body).not.toHaveProperty('assignees');
});

test('fileIssue surfaces API failures', async () => {
  await expect(fileIssue(fakeFetch([{ status: 403, json: { message: 'nope' } }]).fn, 'tok', run, [])).rejects.toThrow(
    'listing open smoke issues failed: HTTP 403',
  );
  await expect(
    fileIssue(fakeFetch([{ status: 200, json: [] }, { status: 500 }]).fn, 'tok', run, []),
  ).rejects.toThrow('creating the label failed: HTTP 500');
});

test('notifySlack posts JSON and throws on an error status', async () => {
  const ok = fakeFetch([{ status: 200 }]);
  await notifySlack(ok.fn, 'https://hooks.example/x', { text: 'hi' });
  expect(ok.calls[0]).toMatchObject({ method: 'POST', body: { text: 'hi' } });
  await expect(notifySlack(fakeFetch([{ status: 404 }]).fn, 'https://hooks.example/x', { text: 'hi' })).rejects.toThrow(
    'HTTP 404',
  );
});

test('buildSlackTestMessage says it is a test and links the run', () => {
  const m = buildSlackTestMessage(run);
  expect(m.text).toContain('Test message');
  expect(m.text).toContain('No action needed');
  expect(m.text).toContain(run.runUrl);
});

test('sendSlackTest posts the test message', async () => {
  const f = fakeFetch([{ status: 200 }]);
  expect(await sendSlackTest(f.fn, 'https://hooks.example/x', run)).toContain('Slack test message sent');
  expect(f.calls[0]).toMatchObject({ url: 'https://hooks.example/x', method: 'POST' });
  expect(String(f.calls[0].body?.text)).toContain('Test message');
});

test('sendSlackTest fails when the webhook is missing or rejects the message', async () => {
  await expect(sendSlackTest(fakeFetch([]).fn, undefined, run)).rejects.toThrow('SLACK_WEBHOOK_URL is not set');
  await expect(sendSlackTest(fakeFetch([]).fn, '', run)).rejects.toThrow('SLACK_WEBHOOK_URL is not set');
  await expect(sendSlackTest(fakeFetch([{ status: 403 }]).fn, 'https://hooks.example/x', run)).rejects.toThrow('HTTP 403');
});
