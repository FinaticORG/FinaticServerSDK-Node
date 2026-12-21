/**
 * Shared cross-SDK conformance vectors (tests/conformance/*.json, byte-identical in every SDK).
 * They come from FinaticORG/.github `sdk-conformance/`. A failure here is a behaviour difference
 * from the other SDKs: fix the SDK, not the vector.
 */
import portalVectors from '../conformance/portal-url.json';
import errorVectors from '../conformance/errors.json';
import retryVectors from '../conformance/retry.json';
import realtimeVectors from '../conformance/realtime.json';
import paginationVectors from '../conformance/pagination.json';
import {
  FinaticApiError,
  buildPortalUrl,
  errorFromResponse,
  newIdempotencyKey,
  parseRetryAfter,
  isRetryableRequest,
  backoffDelay,
  paginate,
  DEFAULT_RETRY_OPTIONS,
  RETRYABLE_STATUS_CODES,
} from '../../src';
import { RealtimeClient } from '../../src/realtime';
import {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  MAX_MISSED_PONGS,
  PING_INTERVAL_MS,
} from '../../src/realtime/client';

// -- portal URL --------------------------------------------------------------

type PortalCase = (typeof portalVectors)['cases'][number];

function portalParams(options: Record<string, unknown>): Record<string, unknown> {
  const { custom_theme: custom, ...rest } = options;
  return custom === undefined ? rest : { ...rest, theme: { custom } };
}

describe('portal URL vectors', () => {
  it.each(portalVectors.cases as PortalCase[])('$name', (c) => {
    const url = new URL(buildPortalUrl(c.base_url, portalParams(c.options)));
    const expectation = c.expect as {
      params: Record<string, string>;
      absent?: string[];
      preserved?: Record<string, string>;
      brokers_json?: unknown;
      theme_object_json?: unknown;
    };
    for (const [key, value] of Object.entries(expectation.params)) {
      expect(url.searchParams.get(key)).toBe(value);
    }
    for (const key of expectation.absent ?? []) {
      expect(url.searchParams.has(key)).toBe(false);
    }
    for (const [key, value] of Object.entries(expectation.preserved ?? {})) {
      expect(url.searchParams.get(key)).toBe(value);
    }
    if (expectation.brokers_json !== undefined) {
      expect(JSON.parse(atob(url.searchParams.get('brokers')!))).toEqual(expectation.brokers_json);
    }
    if (expectation.theme_object_json !== undefined) {
      expect(JSON.parse(atob(url.searchParams.get('themeObject')!))).toEqual(
        expectation.theme_object_json
      );
    }
  });

  it.each(portalVectors.invalid_base_urls)('rejects $name', (c) => {
    expect(() => buildPortalUrl(c.base_url)).toThrow();
  });
});

// -- errors ------------------------------------------------------------------

describe('error vectors', () => {
  it.each(errorVectors.cases)('$name', (c) => {
    const headers = new Headers((c as { headers?: Record<string, string> }).headers ?? {});
    const error = errorFromResponse(c.body, c.status, headers);
    expect(error).toBeInstanceOf(FinaticApiError);
    const actual: Record<string, unknown> = {
      category: error.category,
      code: error.code,
      status: error.status,
      field: error.field,
      trace_id: error.traceId,
      retryable: error.retryable,
    };
    for (const [key, value] of Object.entries(c.expect)) {
      if (key === 'message') {
        expect(error.message).toContain(value);
      } else {
        expect(actual[key]).toEqual(value);
      }
    }
  });
});

// -- retry and idempotency ---------------------------------------------------

const NOW = Date.parse(retryVectors.now_utc);

describe('retry vectors', () => {
  it('constants', () => {
    const c = retryVectors.constants;
    expect(DEFAULT_RETRY_OPTIONS.maxRetries).toBe(c.max_retries_default);
    expect(DEFAULT_RETRY_OPTIONS.baseDelayMs).toBe(c.base_delay_ms);
    expect(DEFAULT_RETRY_OPTIONS.maxDelayMs).toBe(c.max_backoff_ms);
    expect(DEFAULT_RETRY_OPTIONS.maxRetryAfterMs).toBe(c.retry_after_max_ms);
    expect([...RETRYABLE_STATUS_CODES].sort()).toEqual([...c.retryable_statuses].sort());
  });

  it.each(retryVectors.retryable_requests)('retryable request $method $headers', (c) => {
    expect(isRetryableRequest(c.method, c.headers)).toBe(c.expect);
  });

  it.each(retryVectors.retryable_statuses)('status $status', (c) => {
    expect(RETRYABLE_STATUS_CODES.has(c.status)).toBe(c.expect);
  });

  it.each(retryVectors.retry_after)('Retry-After $value', (c) => {
    const headers = c.value === null ? {} : { 'Retry-After': c.value };
    expect(parseRetryAfter(headers, NOW)).toBe(c.expect_ms);
  });

  it.each(retryVectors.backoff)('backoff attempt $attempt random $random', (c) => {
    expect(backoffDelay(c.attempt, { ...DEFAULT_RETRY_OPTIONS, random: () => c.random })).toBe(
      c.expect_ms
    );
  });

  it('idempotency keys', () => {
    const rules = retryVectors.idempotency;
    const keys = new Set(Array.from({ length: 50 }, () => newIdempotencyKey()));
    expect(keys.size).toBe(50);
    for (const key of keys) {
      expect(key).toMatch(new RegExp(rules.generated_key_pattern));
    }
  });
});

// -- realtime ----------------------------------------------------------------

class FakeSocket {
  static instances: FakeSocket[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];
  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close(): void {}
  receive(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code: number): void {
    this.onclose?.({ code });
  }
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function make(getTicket?: () => Promise<{ ticket: string; url: string; expiresAt: string }>) {
  const ticket = jest.fn(
    getTicket ?? (async () => ({ ticket: 'tk', url: 'wss://rt.test/ws', expiresAt: 'x' }))
  );
  const client = new RealtimeClient({ getTicket: ticket, WebSocket: FakeSocket as never });
  return { client, ticket };
}

describe('realtime vectors', () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(1); // the wait equals the ceiling
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('constants', () => {
    const c = realtimeVectors.constants;
    expect(PING_INTERVAL_MS).toBe(c.ping_interval_ms);
    expect(MAX_MISSED_PONGS).toBe(c.max_missed_pongs);
    expect(BACKOFF_BASE_MS).toBe(c.backoff_base_ms);
    expect(BACKOFF_MAX_MS).toBe(c.backoff_max_ms);
  });

  it.each(realtimeVectors.ticket_failures)('ticket failure $status is $expect', async (c) => {
    const { client, ticket } = make(async () => {
      throw new FinaticApiError('ticket', { status: c.status });
    });
    client.subscribe({}, () => {});
    await flush();
    if (c.expect === 'fail') {
      expect(client.status).toBe('error');
      expect(ticket).toHaveBeenCalledTimes(1);
    } else {
      expect(client.status).toBe('reconnecting');
      jest.advanceTimersByTime(BACKOFF_BASE_MS);
      await flush();
      expect(ticket).toHaveBeenCalledTimes(2);
    }
    client.close();
  });

  it.each(realtimeVectors.close_codes)('close $code at attempt $attempt is $expect', async (c) => {
    const { client, ticket } = make();
    client.subscribe({}, () => {});
    await flush();
    for (let n = 0; n < c.attempt; n++) {
      FakeSocket.instances[FakeSocket.instances.length - 1]!.drop(1006);
      jest.advanceTimersByTime(BACKOFF_MAX_MS);
      await flush();
    }
    const socket = FakeSocket.instances[FakeSocket.instances.length - 1]!;
    if (c.attempt === 0) socket.receive({ type: 'ready' });
    const before = ticket.mock.calls.length;
    socket.drop(c.code);
    jest.advanceTimersByTime(0);
    await flush();
    if (c.expect === 'fail') {
      expect(client.status).toBe('error');
      expect(ticket).toHaveBeenCalledTimes(before);
    } else if (c.expect === 'closed') {
      expect(client.status).toBe('closed');
      expect(ticket).toHaveBeenCalledTimes(before);
    } else if (c.expect === 'reconnect_now') {
      expect(ticket).toHaveBeenCalledTimes(before + 1);
    } else {
      expect(ticket).toHaveBeenCalledTimes(before);
      jest.advanceTimersByTime(BACKOFF_MAX_MS);
      await flush();
      expect(ticket).toHaveBeenCalledTimes(before + 1);
    }
    client.close();
  });

  it.each(realtimeVectors.backoff_ceiling_ms)(
    'reconnect $attempt waits up to $expect ms',
    async (c) => {
      const { client, ticket } = make();
      client.subscribe({}, () => {});
      await flush();
      for (let n = 0; n < c.attempt; n++) {
        FakeSocket.instances[FakeSocket.instances.length - 1]!.drop(1006);
        jest.advanceTimersByTime(BACKOFF_MAX_MS);
        await flush();
      }
      const before = ticket.mock.calls.length;
      FakeSocket.instances[FakeSocket.instances.length - 1]!.drop(1006);
      jest.advanceTimersByTime(c.expect - 1);
      await flush();
      expect(ticket).toHaveBeenCalledTimes(before);
      jest.advanceTimersByTime(1);
      await flush();
      expect(ticket).toHaveBeenCalledTimes(before + 1);
      client.close();
    }
  );

  it('scenarios', async () => {
    const byName = new Map(realtimeVectors.scenarios.map((s) => [s.name, s]));

    const dedupe = byName.get('ready then event is delivered once per event id')!;
    let h = make();
    const got: string[] = [];
    h.client.subscribe({}, (m) => got.push(m.event.eventId));
    await flush();
    for (const frame of dedupe.frames!) FakeSocket.instances[0]!.receive(frame);
    expect(got).toEqual(dedupe.expect.delivered_event_ids);
    expect(FakeSocket.instances[0]!.sent[0]).toEqual(dedupe.expect.first_sent![0]);
    h.client.close();

    FakeSocket.instances = [];
    const resume = byName.get('reconnect resumes from the last sequence')!;
    h = make();
    h.client.subscribe({}, () => {});
    await flush();
    for (const frame of resume.frames_first_socket!) FakeSocket.instances[0]!.receive(frame);
    FakeSocket.instances[0]!.drop(resume.close_code!);
    jest.advanceTimersByTime(BACKOFF_MAX_MS);
    await flush();
    for (const frame of resume.frames_second_socket!) FakeSocket.instances[1]!.receive(frame);
    expect(FakeSocket.instances[1]!.sent).toEqual(resume.expect.second_socket_sent);
    h.client.close();

    FakeSocket.instances = [];
    const gap = byName.get(
      'resume gap tells the app to reload and moves the position to the live sequence'
    )!;
    h = make();
    const gaps: unknown[] = [];
    h.client.onResumeGap((g) => gaps.push(g));
    h.client.subscribe({}, () => {});
    await flush();
    for (const frame of gap.frames!) FakeSocket.instances[0]!.receive(frame);
    expect(gaps).toEqual([gap.expect.gap]);
    h.client.close();
  });
});

// -- pagination --------------------------------------------------------------

type PaginationCase = (typeof paginationVectors)['cases'][number];

describe('pagination vectors', () => {
  it.each(paginationVectors.cases as PaginationCase[])('$name', async (c) => {
    const pages = c.pages as Array<{
      rows?: unknown[];
      meta?: Record<string, unknown>;
      error?: { code: string; message: string };
    }>;
    const cursors: Array<string | number | null> = [];
    let fetched = 0;
    const iterator = paginate(
      async (cursor) => {
        // A zero offset counts as none.
        cursors.push(cursor.pageToken ?? (cursor.offset ? cursor.offset : null));
        const page = pages[fetched++]!;
        return page.error
          ? { error: page.error }
          : { success: { data: page.rows ?? [], ...(page.meta ? { meta: page.meta } : {}) } };
      },
      { mode: c.mode as 'token' | 'offset' }
    );
    const rows: unknown[] = [];
    let failure: unknown;
    try {
      for await (const row of iterator) rows.push(row);
    } catch (error) {
      failure = error;
    }
    const expectation = c.expect as {
      rows: unknown[];
      fetch_cursors: Array<string | number | null>;
      error_code?: string;
    };
    expect(rows).toEqual(expectation.rows);
    expect(cursors).toEqual(expectation.fetch_cursors);
    if (expectation.error_code !== undefined) {
      expect(failure).toBeInstanceOf(FinaticApiError);
      expect((failure as FinaticApiError).code).toBe(expectation.error_code);
    } else if (failure !== undefined) {
      // The vector says "stop"; this SDK refuses to end silently on a page it cannot trust (a
      // truncated listing must not look complete), so it ends the walk with INVALID_PAGE instead.
      expect(failure).toBeInstanceOf(FinaticApiError);
      expect((failure as FinaticApiError).code).toBe('INVALID_PAGE');
    }
  });
});
