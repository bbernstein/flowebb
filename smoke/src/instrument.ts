import type { Page } from '@playwright/test';
import { isIgnorableRequestFailure, type GraphQLResponse } from './checks.ts';

export interface GqlCall {
  op: string | undefined;
  variables: Record<string, unknown>;
  status: number;
  body?: GraphQLResponse;
  parseError?: string;
}

export interface PageLog {
  consoleErrors: string[];
  failedRequests: string[];
  badStatus: string[];
  gql: GqlCall[];
  /** Resolves once every GraphQL response seen so far has been parsed. */
  settle(): Promise<void>;
}

/** Records console errors, failed requests, 4xx/5xx and GraphQL calls on a page. */
export function instrument(page: Page, apiUrl: string): PageLog {
  const pending: Promise<void>[] = [];
  const log: PageLog = {
    consoleErrors: [],
    failedRequests: [],
    badStatus: [],
    gql: [],
    settle: async () => {
      await Promise.all(pending);
    },
  };
  page.on('console', (m) => {
    if (m.type() === 'error') log.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on('pageerror', (e) => log.consoleErrors.push(`pageerror: ${e.message.slice(0, 300)}`));
  page.on('requestfailed', (r) => {
    const err = r.failure()?.errorText;
    if (!isIgnorableRequestFailure(r.url(), err)) log.failedRequests.push(`${r.url().slice(0, 150)} ${err}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) log.badStatus.push(`${r.status()} ${r.url().slice(0, 150)}`);
    if (r.url().startsWith(apiUrl) && r.request().method() === 'POST') {
      pending.push(
        (async () => {
          let op: string | undefined;
          let variables: Record<string, unknown> = {};
          try {
            const req = r.request().postDataJSON();
            op = req?.operationName;
            variables = req?.variables ?? {};
            log.gql.push({ op, variables, status: r.status(), body: (await r.json()) as GraphQLResponse });
          } catch (e) {
            log.gql.push({ op, variables, status: r.status(), parseError: String(e) });
          }
        })(),
      );
    }
  });
  return log;
}

/**
 * Chromium drops a response body once its page navigates (here: reloads), so
 * Playwright cannot read it. That is a limit of the test, not an API error.
 */
export function isUnreadableBody(parseError: string | undefined): boolean {
  return !!parseError && /navigated away|No resource with given identifier/.test(parseError);
}
