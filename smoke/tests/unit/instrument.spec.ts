import { expect, test } from '@playwright/test';
import { instrument, isUnreadableBody, readWithTimeout, type InstrumentablePage } from '../../src/instrument.ts';

const API = 'https://api.example.test/graphql';

type Handler = (arg: unknown) => void;

/** A stand-in page that lets a test emit events to the listeners instrument() adds. */
function fakePage() {
  const handlers = new Map<string, Handler[]>();
  const page = {
    on(event: string, fn: Handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), fn]);
      return page;
    },
  };
  return {
    page: page as unknown as InstrumentablePage,
    emit(event: string, arg: unknown) {
      for (const fn of handlers.get(event) ?? []) fn(arg);
    },
  };
}

function fakeResponse(json: () => Promise<unknown>) {
  return {
    url: () => API,
    status: () => 200,
    json,
    request: () => ({
      method: () => 'POST',
      postDataJSON: () => ({ operationName: 'GetTides', variables: { stationId: '9414290' } }),
    }),
  };
}

test('readWithTimeout returns the value when the read settles in time', async () => {
  await expect(readWithTimeout(async () => 42, 1_000)).resolves.toBe(42);
});

test('readWithTimeout passes on the read error', async () => {
  await expect(readWithTimeout(() => Promise.reject(new Error('boom')), 1_000)).rejects.toThrow('boom');
});

test('readWithTimeout rejects with an unreadable-body error when the read never settles', async () => {
  const err: string = await readWithTimeout(() => new Promise<string>(() => {}), 20).catch((e: unknown) => String(e));
  expect(err).toContain('response body read timed out after 20ms');
  expect(isUnreadableBody(err)).toBe(true);
});

// Issue #51: a response cut off by page.reload() can leave response.json()
// pending forever. settle() must still resolve, and record the call.
test('settle resolves when a GraphQL body read never settles', async () => {
  const { page, emit } = fakePage();
  const log = instrument(page, API, 20);

  emit('response', fakeResponse(() => new Promise(() => {})));
  await log.settle();

  expect(log.gql).toHaveLength(1);
  expect(log.gql[0].op).toBe('GetTides');
  expect(log.gql[0].variables).toEqual({ stationId: '9414290' });
  expect(isUnreadableBody(log.gql[0].parseError)).toBe(true);
});

test('settle records a readable GraphQL body', async () => {
  const { page, emit } = fakePage();
  const log = instrument(page, API, 1_000);

  emit('response', fakeResponse(async () => ({ data: { tides: { nearestStation: '9414290' } } })));
  await log.settle();

  expect(log.gql).toHaveLength(1);
  expect(log.gql[0].parseError).toBeUndefined();
  expect(log.gql[0].body).toEqual({ data: { tides: { nearestStation: '9414290' } } });
});
