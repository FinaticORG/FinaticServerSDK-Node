import WebSocket from 'ws';

import { FinaticApiError } from '../../src';
import { RealtimeClient, RealtimeError } from '../../src/realtime';
import type {
  RealtimeResumeGap,
  RealtimeSocket,
  RealtimeStatus,
  RealtimeTicket,
} from '../../src/realtime';
import { clientFor, fail, ok } from '../helpers/fake-http';

class FakeSocket implements RealtimeSocket {
  static instances: FakeSocket[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  sent: Array<Record<string, unknown>> = [];
  /** The ticket auth message (first message after open), kept apart from protocol frames. */
  auth: Array<Record<string, unknown>> = [];
  closed: number | undefined;
  constructor(readonly url: string) {
    FakeSocket.instances.push(this);
  }
  send(data: string): void {
    const message = JSON.parse(data) as Record<string, unknown>;
    (message['type'] === 'auth' ? this.auth : this.sent).push(message);
  }
  close(code?: number): void {
    this.closed = code;
  }
  receive(frame: Record<string, unknown>): void {
    // A real server answers only after the socket opened.
    if (this.auth.length === 0) this.onopen?.({});
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code: number): void {
    this.onclose?.({ code });
  }
}

const ticket: RealtimeTicket = {
  ticket: 'tk 1',
  url: 'wss://rt.test/ws',
  expiresAt: '2026-12-15T00:00:30Z',
};

function make(getTicket: () => Promise<RealtimeTicket> = async () => ticket) {
  const getTicketMock = jest.fn(getTicket);
  const client = new RealtimeClient({
    getTicket: getTicketMock,
    WebSocket: FakeSocket as never,
  });
  const statuses: RealtimeStatus[] = [];
  const errors: RealtimeError[] = [];
  const gaps: RealtimeResumeGap[] = [];
  client.onStatusChange((s) => statuses.push(s));
  client.onError((e) => errors.push(e));
  client.onResumeGap((g) => gaps.push(g));
  return { client, getTicketMock, statuses, errors, gaps };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

const event = (eventId: string) => ({ eventId, eventType: 'order.updated', schemaVersion: 'v1' });
const eventFrame = (sequence: number, eventId: string, subscriptionId = 's1') => ({
  type: 'event',
  sequence,
  subscriptionId,
  event: event(eventId),
});

beforeEach(() => {
  FakeSocket.instances = [];
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('RealtimeClient', () => {
  it('fetches a ticket, connects with it, subscribes on ready and delivers deduped events', async () => {
    const { client, statuses } = make();
    const received: string[] = [];
    client.subscribe({ events: ['order.updated'], accounts: ['a1'] }, (m) =>
      received.push(`${m.sequence}:${m.event.eventId}`)
    );
    expect(client.status).toBe('connecting');
    await flush();
    const socket = FakeSocket.instances[0]!;
    // The ticket is never in the URL; it is the first message once open.
    expect(socket.url).toBe('wss://rt.test/ws');
    expect(socket.auth).toHaveLength(0);
    socket.receive({ type: 'ready', latestSequence: 10, heartbeatSeconds: 30 });
    expect(socket.auth).toEqual([{ type: 'auth', ticket: 'tk 1' }]);
    expect(socket.sent[0]).toEqual({
      type: 'subscribe',
      requestId: 's1',
      subscriptionId: 's1',
      eventTypes: ['order.updated'],
      accountIds: ['a1'],
    });
    socket.receive(eventFrame(11, 'e1'));
    socket.receive(eventFrame(11, 'e1'));
    socket.receive(eventFrame(12, 'e2'));
    expect(received).toEqual(['11:e1', '12:e2']);
    expect(statuses).toEqual(['connecting', 'open']);
    expect(client.getStatus()).toBe('open');
  });

  it('pings every heartbeat and reconnects after two missed pongs, resuming from lastSequence', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const { client, getTicketMock } = make();
    client.subscribe({}, () => {});
    await flush();
    const first = FakeSocket.instances[0]!;
    first.receive({ type: 'ready', latestSequence: 5, heartbeatSeconds: 1 });
    first.receive(eventFrame(7, 'e1'));
    jest.advanceTimersByTime(1000);
    expect(first.sent.filter((m) => m['type'] === 'ping')).toHaveLength(1);
    first.receive({ type: 'pong' });
    jest.advanceTimersByTime(2000);
    expect(first.sent.filter((m) => m['type'] === 'ping')).toHaveLength(3);
    jest.advanceTimersByTime(1000);
    expect(client.status).toBe('reconnecting');
    jest.advanceTimersByTime(1);
    await flush();
    expect(getTicketMock).toHaveBeenCalledTimes(2);
    const second = FakeSocket.instances[1]!;
    second.receive({ type: 'ready', latestSequence: 99 });
    expect(second.sent).toContainEqual({ type: 'resume', fromSequence: 7 });
  });

  it('uses the default heartbeat for 0 and never pings in a tight loop', async () => {
    const { client } = make();
    client.subscribe({}, () => {});
    await flush();
    const socket = FakeSocket.instances[0]!;
    socket.receive({ type: 'ready', latestSequence: 0, heartbeatSeconds: 0 });
    jest.advanceTimersByTime(29_999);
    expect(socket.sent.filter((m) => m['type'] === 'ping')).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(socket.sent.filter((m) => m['type'] === 'ping')).toHaveLength(1);
  });

  it('delivers events without a string eventId instead of dropping them as duplicates', async () => {
    const { client } = make();
    const received: number[] = [];
    client.subscribe({}, (e) => received.push(e.sequence));
    await flush();
    const socket = FakeSocket.instances[0]!;
    socket.receive({ type: 'ready', latestSequence: 0 });
    for (const sequence of [1, 2]) {
      socket.receive({
        type: 'event',
        sequence,
        subscriptionId: 's1',
        event: { eventType: 'order.updated' },
      });
    }
    expect(received).toEqual([1, 2]);
  });

  it('sets a socket error handler so an erroring ws-like socket cannot crash the process', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const { client } = make();
    client.subscribe({}, () => {});
    await flush();
    const socket = FakeSocket.instances[0]!;
    // A real `ws` socket is an EventEmitter that throws an 'error' event when no listener exists.
    expect(typeof socket.onerror).toBe('function');
    expect(() => socket.onerror?.({ message: 'ECONNREFUSED' })).not.toThrow();
    socket.drop(1006);
    expect(client.status).toBe('reconnecting');
  });

  it('keeps the error handler on a dropped socket', async () => {
    const { client } = make();
    const handle = client.subscribe({}, () => {});
    await flush();
    const socket = FakeSocket.instances[0]!;
    handle.unsubscribe();
    expect(() => socket.onerror?.({})).not.toThrow();
  });

  it('refuses a ws:// ticket URL except for localhost', async () => {
    const { client } = make(async () => ({ ...ticket, url: 'ws://evil.test/ws' }));
    client.subscribe({}, () => {});
    await flush();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(client.status).toBe('error');
    const local = make(async () => ({ ...ticket, url: 'ws://localhost:8080/ws' }));
    local.client.subscribe({}, () => {});
    await flush();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('redacts the ticket from a socket constructor error', async () => {
    class Throwing {
      constructor(url: string) {
        throw new SyntaxError(`Invalid URL: ${url}`);
      }
    }
    const client = new RealtimeClient({
      getTicket: async () => ticket,
      WebSocket: Throwing as never,
    });
    client.subscribe({}, () => {});
    await flush();
    expect(client.status).toBe('error');
    expect(client.getError()?.message).not.toContain('tk');
    expect(client.getError()?.message).toContain('ticket=[redacted]');
  });

  it('emits resume gaps and moves the sequence forward', async () => {
    const { client, gaps } = make();
    client.subscribe({}, () => {});
    await flush();
    FakeSocket.instances[0]!.receive({ type: 'ready', latestSequence: 1 });
    FakeSocket.instances[0]!.receive({
      type: 'resume_gap',
      fromSequence: 2,
      earliestSequence: 50,
      latestSequence: 60,
    });
    expect(gaps).toEqual([
      { action: 'refresh_via_rest', fromSequence: 2, earliestSequence: 50, latestSequence: 60 },
    ]);
  });

  it('routes handler exceptions and error frames to onError, dropping invalid subscriptions', async () => {
    const { client, errors } = make();
    client.subscribe({}, () => {
      throw new Error('handler broke');
    });
    await flush();
    const socket = FakeSocket.instances[0]!;
    socket.receive({ type: 'ready', latestSequence: 0 });
    socket.receive(eventFrame(1, 'e1'));
    expect(errors[0]).toMatchObject({ code: 'handler_error', message: 'handler broke' });
    socket.receive({
      type: 'error',
      code: 'invalid_subscription',
      requestId: 's1',
      message: 'bad',
    });
    expect(errors[1]).toMatchObject({ code: 'invalid_subscription', subscriptionId: 's1' });
    expect(client.status).toBe('closed');
  });

  it('treats 4400 and 4403 as fatal, 1000 as closed', async () => {
    for (const [code, status] of [
      [4403, 'error'],
      [4400, 'error'],
      [1000, 'closed'],
    ] as const) {
      FakeSocket.instances = [];
      const { client, getTicketMock } = make();
      client.subscribe({}, () => {});
      await flush();
      FakeSocket.instances[0]!.receive({ type: 'ready', latestSequence: 0 });
      FakeSocket.instances[0]!.drop(code);
      expect(client.status).toBe(status);
      if (status === 'error') expect(client.getError()).toMatchObject({ code });
      jest.advanceTimersByTime(60_000);
      await flush();
      expect(getTicketMock).toHaveBeenCalledTimes(1);
    }
  });

  it('re-tickets immediately on 4401 and backs off on other closes', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    const { client, getTicketMock } = make();
    client.subscribe({}, () => {});
    await flush();
    FakeSocket.instances[0]!.drop(4401);
    jest.advanceTimersByTime(0);
    await flush();
    expect(getTicketMock).toHaveBeenCalledTimes(2);
    FakeSocket.instances[1]!.drop(1006);
    jest.advanceTimersByTime(249);
    await flush();
    expect(getTicketMock).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(600);
    await flush();
    expect(getTicketMock).toHaveBeenCalledTimes(3);
  });

  it('fails on fatal ticket statuses and retries on others', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const fatal = make(async () => {
      throw new FinaticApiError('forbidden', { status: 403 });
    });
    fatal.client.subscribe({}, () => {});
    await flush();
    expect(fatal.client.status).toBe('error');
    expect(fatal.client.getError()).toMatchObject({ code: 403 });
    expect(FakeSocket.instances).toHaveLength(0);

    let calls = 0;
    const flaky = make(async () => {
      calls += 1;
      if (calls === 1) throw new FinaticApiError('unavailable', { status: 503 });
      return ticket;
    });
    flaky.client.subscribe({}, () => {});
    await flush();
    expect(flaky.client.status).toBe('reconnecting');
    jest.advanceTimersByTime(1);
    await flush();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it('closes with the last subscription and on close()', async () => {
    const { client } = make();
    const a = client.subscribe({}, () => {});
    const b = client.subscribe({}, () => {});
    await flush();
    const socket = FakeSocket.instances[0]!;
    socket.receive({ type: 'ready', latestSequence: 0 });
    a.unsubscribe();
    expect(socket.sent).toContainEqual({ type: 'unsubscribe', subscriptionId: 's1' });
    expect(client.status).toBe('open');
    b.unsubscribe();
    expect(client.status).toBe('closed');
    expect(socket.closed).toBe(1000);

    const second = make();
    second.client.subscribe({}, () => {});
    await flush();
    second.client.close();
    expect(second.client.status).toBe('closed');
  });

  it('reports a clear error when no WebSocket implementation exists', async () => {
    const original = (globalThis as { WebSocket?: unknown }).WebSocket;
    delete (globalThis as { WebSocket?: unknown }).WebSocket;
    try {
      const client = new RealtimeClient({ getTicket: async () => ticket });
      client.subscribe({}, () => {});
      await flush();
      expect(client.status).toBe('error');
      expect(client.getError()).toMatchObject({ code: 'no_websocket' });
    } finally {
      if (original) (globalThis as { WebSocket?: unknown }).WebSocket = original;
    }
  });
});

describe('FinaticServer.realtime()', () => {
  // Fake timers are on: let the scripted HTTP round trip finish by draining microtasks.
  const settle = async () => {
    for (let i = 0; i < 200; i++) await Promise.resolve();
  };

  it('requires a started session', () => {
    expect(() => clientFor([]).finatic.realtime()).toThrow(/startSession/);
  });

  it('fetches a ticket through realtimeApi.createRealtimeTicket on every connect', async () => {
    const { finatic, requests } = clientFor({
      data: ok({ ticket: 'abc', url: 'wss://rt.test/ws', expires_at: 'soon' }),
    });
    finatic.setSessionContext('sess', 'co');
    const client = finatic.realtime({ WebSocket: FakeSocket as never });
    expect(finatic.realtime()).toBe(client);
    client.subscribe({}, () => {});
    await settle();
    expect(requests[0]).toMatchObject({ method: 'POST', path: '/api/v1/realtime/ticket' });
    expect(requests[0]?.headers['x-session-id']).toBe('sess');
    expect(FakeSocket.instances[FakeSocket.instances.length - 1]?.url).toBe('wss://rt.test/ws');
    client.close();
  });

  it('close() closes the realtime socket and the next realtime() opens a new client', async () => {
    const { finatic } = clientFor({
      data: ok({ ticket: 'abc', url: 'wss://rt.test/ws', expires_at: 'soon' }),
    });
    finatic.setSessionContext('sess', 'co');
    const client = finatic.realtime({ WebSocket: FakeSocket as never });
    client.subscribe({}, () => {});
    await settle();
    const socket = FakeSocket.instances[FakeSocket.instances.length - 1]!;
    await finatic.close();
    expect(socket.closed).toBe(1000);
    expect(client.status).toBe('closed');
    expect(finatic.realtime({ WebSocket: FakeSocket as never })).not.toBe(client);
  });

  it('turns a ticket error into a fatal realtime error', async () => {
    const { finatic } = clientFor({ status: 403, data: fail('FORBIDDEN', 'no') });
    finatic.setSessionContext('sess', 'co');
    const client = finatic.realtime({ WebSocket: FakeSocket as never });
    client.subscribe({}, () => {});
    await settle();
    expect(client.status).toBe('error');
    expect(client.getError()).toMatchObject({ code: 403 });
  });
});

describe('realtime with a real ws socket', () => {
  it('survives a refused connection and reconnects instead of crashing the process', async () => {
    jest.useRealTimers();
    const client = new RealtimeClient({
      getTicket: async () => ({ ticket: 'tk', url: 'ws://127.0.0.1:1/ws', expiresAt: '' }),
      WebSocket: WebSocket as never,
    });
    const statuses: RealtimeStatus[] = [];
    client.onStatusChange((s) => statuses.push(s));
    client.subscribe({}, () => {});
    await new Promise((resolve) => setTimeout(resolve, 1500));
    client.close();
    expect(statuses).toContain('reconnecting');
  });
});
