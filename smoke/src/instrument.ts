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

/** How long to wait for a GraphQL response body before treating it as unreadable. */
export const BODY_READ_TIMEOUT_MS = 5_000;

const BODY_READ_TIMEOUT_MESSAGE = 'response body read timed out';

/**
 * Resolves with `read()`, or rejects once `ms` pass. A response cut off by a
 * reload can leave `response.json()` pending forever, which would hang
 * `settle()` and every poll that calls it (issue #51).
 */
export async function readWithTimeout<T>(read: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${BODY_READ_TIMEOUT_MESSAGE} after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([read(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** The parts of a Playwright page that `instrument` listens to. */
export type InstrumentablePage = Pick<Page, 'on'>;

/** Records console errors, failed requests, 4xx/5xx and GraphQL calls on a page. */
export function instrument(page: InstrumentablePage, apiUrl: string, bodyReadTimeoutMs = BODY_READ_TIMEOUT_MS): PageLog {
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
            log.gql.push({ op, variables, status: r.status(), body: (await readWithTimeout(() => r.json(), bodyReadTimeoutMs)) as GraphQLResponse });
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
 * Playwright cannot read it, or the read never settles and times out. That is
 * a limit of the test, not an API error.
 */
export function isUnreadableBody(parseError: string | undefined): boolean {
  return !!parseError && /navigated away|No resource with given identifier|response body read timed out/.test(parseError);
}
