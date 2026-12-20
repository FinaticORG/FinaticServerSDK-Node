/**
 * Pins the server SDK's realtime behaviour that differs from the client SDK's (ticket-failure status
 * extraction, the no-WebSocket message, the `status` getter and public `close()`). Holds before and after the
 * realtime client moves into src/core.
 */
import { FinaticApiError } from '../../src';
import { RealtimeClient } from '../../src/realtime';

class Sock {
  static instances: Sock[] = [];
  onmessage: ((event: any) => void) | null = null;
  onclose: ((event: any) => void) | null = null;
  sent: Array<Record<string, any>> = [];
  closed: number | undefined;
  constructor(readonly url: string) {
    Sock.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(code?: number): void {
    this.closed = code;
  }
  receive(frame: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const ticket = { ticket: 't', url: 'wss://rt.test/ws', expiresAt: '' };
const settle = () => jest.advanceTimersByTimeAsync(0);

async function failWith(error: unknown) {
  const client = new RealtimeClient({
    getTicket: jest.fn().mockRejectedValue(error),
    WebSocket: Sock as never,
  });
  client.subscribe({}, jest.fn());
  await settle();
  return client;
}

describe('server SDK realtime: ticket failure status', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Sock.instances = [];
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each([400, 401, 403, 404, 422])('a FinaticApiError with status %i is fatal', async (status) => {
    const client = await failWith(new FinaticApiError('nope', { status }));
    expect(client.status).toBe('error');
    expect(client.getError()).toMatchObject({ code: status, message: 'nope', name: 'RealtimeError' });
    expect(Sock.instances).toHaveLength(0);
  });

  it('any object with a numeric status, or response.status, counts (status wins)', async () => {
    for (const [error, code] of [
      [{ status: 401 }, 401],
      [{ response: { status: 403 } }, 403],
      [{ status: 404, response: { status: 503 } }, 404],
    ] as const) {
      const client = await failWith(error);
      expect(client.status).toBe('error');
      expect(client.getError()?.code).toBe(code);
    }
  });

  it.each([429, 500, 502, 503])('status %i is retried', async (status) => {
    const client = await failWith({ status });
    expect(client.status).toBe('reconnecting');
  });

  it('non-numeric or missing statuses are retried', async () => {
    for (const error of [{ status: '401' }, { response: {} }, new Error('x'), null, undefined]) {
      const client = await failWith(error);
      expect(client.status).toBe('reconnecting');
    }
  });

  it('a fatal error that is not an Error gets the generic message', async () => {
    const client = await failWith({ status: 401 });
    expect(client.getError()?.message).toBe('Realtime ticket request failed');
  });
});

describe('server SDK realtime: surface and no-WebSocket error', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    Sock.instances = [];
  });
  afterEach(() => jest.useRealTimers());

  it('reports no_websocket with the Node-oriented message', async () => {
    const original = (globalThis as any).WebSocket;
    delete (globalThis as any).WebSocket;
    try {
      const client = new RealtimeClient({ getTicket: async () => ticket });
      client.subscribe({}, jest.fn());
      await settle();
      expect(client.status).toBe('error');
      expect(client.getError()).toMatchObject({
        code: 'no_websocket',
        message: 'No WebSocket implementation available: use Node 22+ or pass { WebSocket } from the "ws" package',
      });
    } finally {
      (globalThis as any).WebSocket = original;
    }
  });

  it('`status` mirrors getStatus() through the whole lifecycle', async () => {
    const client = new RealtimeClient({ getTicket: async () => ticket, WebSocket: Sock as never });
    const seen: string[] = [];
    client.onStatusChange((s) => seen.push(`${s}:${client.status}:${client.getStatus()}`));
    expect(client.status).toBe('idle');
    const sub = client.subscribe({}, jest.fn());
    await settle();
    expect(client.status).toBe('connecting');
    Sock.instances[0]!.receive({ type: 'ready', latestSequence: 0 });
    expect(client.status).toBe('open');
    sub.unsubscribe();
    expect(client.status).toBe('closed');
    expect(seen).toEqual(['connecting:connecting:connecting', 'open:open:open', 'closed:closed:closed']);
  });

  it('close() is public: drops every subscription and the socket, and a new subscribe reconnects', async () => {
    const client = new RealtimeClient({ getTicket: async () => ticket, WebSocket: Sock as never });
    const first = jest.fn();
    client.subscribe({}, first);
    client.subscribe({}, jest.fn());
    await settle();
    const socket = Sock.instances[0]!;
    socket.receive({ type: 'ready', latestSequence: 0 });
    client.close();
    expect(client.status).toBe('closed');
    expect(socket.closed).toBe(1000);
    // The old socket's frames no longer reach any handler.
    socket.receive({
      type: 'event',
      sequence: 1,
      subscriptionId: 's1',
      event: { eventId: 'e1', eventType: 'order.updated', schemaVersion: 'v1' },
    });
    expect(first).not.toHaveBeenCalled();
    client.subscribe({}, jest.fn());
    await settle();
    expect(Sock.instances).toHaveLength(2);
    expect(client.status).toBe('connecting');
  });
});
