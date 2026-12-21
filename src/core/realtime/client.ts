/**
 * Realtime WebSocket client shared by both TypeScript SDKs: one shared socket per SDK client instance.
 *
 * Opens on the first subscription and closes with the last. Uses the global `WebSocket` (or an injected
 * constructor) and timers, so it runs in browsers, React Native and Node 22+ (inject `ws` on older Node).
 *
 * Beta: realtime is rolling out and may not be enabled on every environment
 * yet. Keep webhooks for durable delivery and REST for the first load and for
 * recovery after `onResumeGap`.
 *
 * What differs per SDK is injected (`RealtimeClientHooks`); each SDK's `src/realtime/client.ts` subclasses
 * `RealtimeClientCore` with its event types and keeps exactly the public surface it had before.
 */

import {
  RealtimeError,
  type RealtimeClientOptions,
  type RealtimeHandlerOf,
  type RealtimeResumeGap,
  type RealtimeSocket,
  type RealtimeSocketConstructor,
  type RealtimeStatus,
  type RealtimeSubscribeOptionsOf,
  type RealtimeSubscription,
} from './types';
import { parseJsonLossless } from '../decimal';

export const PING_INTERVAL_MS = 30_000;
export const MAX_MISSED_PONGS = 2;
export const BACKOFF_BASE_MS = 500;
export const BACKOFF_MAX_MS = 30_000;
const DEDUPE_CAPACITY = 1_000;
/** The server drops frames past `ready.limits.maxMessagesPerSecond` (10): sends are queued to stay under it. */
const DEFAULT_MESSAGES_PER_SECOND = 10;
const PACING_MARGIN_MS = 50;
/** Smallest heartbeat honoured (the shared conformance scenario uses 0.1 s); 0 or less uses the default. */
const MIN_HEARTBEAT_MS = 100;
const FATAL_TICKET_STATUSES = new Set([400, 401, 403, 404, 422]);

type StatusListener = (status: RealtimeStatus, error?: RealtimeError) => void;
type ErrorListener = (error: RealtimeError) => void;
type ResumeGapListener = (gap: RealtimeResumeGap) => void;

interface ActiveSubscription<TEvent, TEventType extends string> {
  id: string;
  options: RealtimeSubscribeOptionsOf<TEventType>;
  handler: RealtimeHandlerOf<TEvent>;
}

/** What differs between the SDKs; each passes its own. */
export interface RealtimeClientHooks {
  /** HTTP status behind a failed ticket request (each SDK's own error types), or undefined when there is none. */
  ticketFailureStatus(error: unknown): number | undefined;
  /** Message of the `no_websocket` error raised when neither an injected nor a global `WebSocket` exists. */
  noWebSocketMessage: string;
}

/** A stream position: an integer >= 0. */
const isSequence = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

type ServerFrame = { type?: unknown } & Record<string, unknown>;

/** `wss:` always; `ws:` only for localhost. */
function isSecureSocketUrl(value: string): boolean {
  try {
    const { protocol, hostname } = new URL(value);
    return (
      protocol === 'wss:' ||
      (protocol === 'ws:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname))
    );
  } catch {
    return false;
  }
}

/** Remove the one-time ticket (raw or URL-encoded) and any `ticket=` query value from error text. */
function redactTicket(message: string, secrets: string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (secret) {
      out = out
        .split(secret)
        .join('[redacted]')
        .split(encodeURIComponent(secret))
        .join('[redacted]');
    }
  }
  return out.replace(/ticket=[^&\s"']*/g, 'ticket=[redacted]');
}

/** See the file comment. */
export class RealtimeClientCore<
  TEvent extends { eventId: string },
  TEventType extends string = string,
> {
  protected readonly subscriptions = new Map<string, ActiveSubscription<TEvent, TEventType>>();
  private readonly statusListeners = new Set<StatusListener>();
  private readonly errorListeners = new Set<ErrorListener>();
  private readonly gapListeners = new Set<ResumeGapListener>();
  /** `<subscriptionId>:<eventId>` keys, oldest first. */
  private readonly seen = new Set<string>();
  protected state: RealtimeStatus = 'idle';
  private lastError: RealtimeError | undefined;
  private socket: RealtimeSocket | null = null;
  private ready = false;
  /** Bumped to invalidate an in-flight ticket fetch. */
  private generation = 0;
  private attempt = 0;
  private nextSubscriptionId = 1;
  private lastSequence: number | undefined;
  private pendingPings = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private outbox: Array<Record<string, unknown>> = [];
  private sentAt: number[] = [];
  private rateLimit = DEFAULT_MESSAGES_PER_SECOND;
  private drainTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly options: RealtimeClientOptions,
    private readonly hooks: RealtimeClientHooks
  ) {}

  /**
   * Subscribe to events for the signed-in end user. `events` and `accounts`
   * are optional filters (omitted = all). Opens the socket if it is not open.
   */
  subscribe(
    options: RealtimeSubscribeOptionsOf<TEventType>,
    handler: RealtimeHandlerOf<TEvent>
  ): RealtimeSubscription {
    const id = `s${this.nextSubscriptionId++}`;
    const subscription: ActiveSubscription<TEvent, TEventType> = {
      id,
      options,
      handler,
    };
    this.subscriptions.set(id, subscription);
    if (this.ready) {
      this.sendSubscribe(subscription);
    } else if (this.state === 'idle' || this.state === 'closed' || this.state === 'error') {
      void this.connect();
    }
    return { id, unsubscribe: () => this.unsubscribe(id) };
  }

  /** `idle`, `connecting`, `open`, `reconnecting`, `closed` or `error`. */
  getStatus(): RealtimeStatus {
    return this.state;
  }

  /** The error behind the `error` status, if any. */
  getError(): RealtimeError | undefined {
    return this.lastError;
  }

  /** Connection state changes. Returns a function that removes the listener. */
  onStatusChange(listener: StatusListener): () => void {
    return this.addListener(this.statusListeners, listener);
  }

  /** Server error frames (`invalid_subscription`, `rate_limited`, ...) and handler exceptions. */
  onError(listener: ErrorListener): () => void {
    return this.addListener(this.errorListeners, listener);
  }

  /** Emitted when missed events cannot be replayed: reload state through REST. */
  onResumeGap(listener: ResumeGapListener): () => void {
    return this.addListener(this.gapListeners, listener);
  }

  private addListener<T>(set: Set<T>, listener: T): () => void {
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  private unsubscribe(id: string): void {
    if (!this.subscriptions.delete(id)) {
      return;
    }
    if (this.subscriptions.size === 0) {
      this.close();
    } else if (this.ready) {
      this.send({ type: 'unsubscribe', subscriptionId: id });
    }
  }

  /** Close the socket (the last subscription is already gone when this is called from `unsubscribe`). */
  protected close(): void {
    this.teardown();
    this.attempt = 0;
    this.lastSequence = undefined;
    this.seen.clear();
    this.setStatus('closed');
  }

  private teardown(): void {
    this.generation++;
    this.ready = false;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPing();
    this.clearOutbox();
    this.dropSocket();
  }

  private dropSocket(): void {
    const socket = this.socket;
    this.socket = null;
    if (!socket) {
      return;
    }
    socket.onopen = socket.onmessage = socket.onclose = null;
    // Keep a no-op: a late 'error' on a dropped `ws` socket must not crash the process.
    socket.onerror = () => {};
    try {
      socket.close(1000);
    } catch {
      // Already closed.
    }
  }

  private setStatus(status: RealtimeStatus, error?: RealtimeError): void {
    this.lastError = error;
    if (status === this.state && !error) {
      return;
    }
    this.state = status;
    this.statusListeners.forEach((listener) => listener(status, error));
  }

  private async connect(): Promise<void> {
    const generation = ++this.generation;
    this.setStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    let url: string;
    let authMessage: string;
    let ticketValue: string;
    let base: string;
    try {
      const issued = await this.options.getTicket();
      ticketValue = issued.ticket;
      base = issued.url;
      // The ticket is the first message after open, never part of the URL: URLs end up in proxy and access logs.
      url = base;
      authMessage = JSON.stringify({ type: 'auth', ticket: ticketValue });
    } catch (error) {
      if (generation === this.generation) {
        this.handleTicketFailure(error);
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }
    if (!isSecureSocketUrl(base)) {
      this.fail(
        new RealtimeError('Realtime URL must use wss:// (ws:// is only allowed for localhost)')
      );
      return;
    }
    const SocketConstructor =
      this.options.WebSocket ?? (globalThis as { WebSocket?: RealtimeSocketConstructor }).WebSocket;
    if (!SocketConstructor) {
      this.fail(new RealtimeError(this.hooks.noWebSocketMessage, 'no_websocket'));
      return;
    }
    let socket: RealtimeSocket;
    try {
      socket = new SocketConstructor(url);
    } catch (error) {
      this.fail(
        new RealtimeError(
          redactTicket(error instanceof Error ? error.message : 'WebSocket open failed', [
            ticketValue,
            url,
          ])
        )
      );
      return;
    }
    this.socket = socket;
    // `ws` is an EventEmitter and throws an unhandled 'error' (ECONNREFUSED, a rejected upgrade) as an
    // uncaught exception; the 'close' that follows drives the reconnect.
    socket.onerror = () => {};
    socket.onopen = () => socket.send(authMessage);
    socket.onmessage = (event) => this.handleMessage(event.data);
    socket.onclose = (event) => {
      this.socket = null;
      this.handleClose(event.code);
    };
  }

  private handleTicketFailure(error: unknown): void {
    const status = this.hooks.ticketFailureStatus(error);
    if (status !== undefined && FATAL_TICKET_STATUSES.has(status)) {
      this.fail(
        new RealtimeError(
          error instanceof Error ? error.message : 'Realtime ticket request failed',
          status
        )
      );
    } else {
      this.scheduleReconnect(false);
    }
  }

  private handleClose(code: number): void {
    this.ready = false;
    this.stopPing();
    if (code === 4400 || code === 4403) {
      this.fail(
        new RealtimeError(
          code === 4403
            ? 'No granted account left; run Finatic Connect again'
            : 'Realtime connection closed for a malformed message',
          code
        )
      );
    } else if (code === 1000) {
      this.setStatus('closed');
    } else {
      // 4401/4410 get a new ticket at once; everything else (including 4429) backs off.
      this.scheduleReconnect((code === 4401 || code === 4410) && this.attempt === 0);
    }
  }

  private fail(error: RealtimeError): void {
    this.teardown();
    this.attempt = 0;
    this.setStatus('error', error);
  }

  private scheduleReconnect(immediate: boolean): void {
    this.teardown();
    const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** this.attempt);
    const delay = immediate ? 0 : Math.random() * ceiling;
    this.attempt++;
    this.setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private handleMessage(data: unknown): void {
    let frame: ServerFrame;
    try {
      frame = parseJsonLossless<ServerFrame>(String(data));
    } catch {
      return;
    }
    switch (frame.type) {
      case 'ready':
        this.handleReady(frame);
        break;
      case 'event':
        this.handleEvent(frame);
        break;
      case 'pong':
        this.pendingPings = 0;
        break;
      case 'resume_gap':
        this.handleResumeGap(frame);
        break;
      case 'error':
        this.handleServerError(frame);
        break;
      default:
        break;
    }
  }

  private handleReady(frame: ServerFrame): void {
    this.ready = true;
    this.attempt = 0;
    const limits = frame['limits'] as { maxMessagesPerSecond?: unknown } | undefined;
    const perSecond = limits?.maxMessagesPerSecond;
    this.rateLimit =
      typeof perSecond === 'number' && Number.isInteger(perSecond) && perSecond > 0
        ? perSecond
        : DEFAULT_MESSAGES_PER_SECOND;
    this.subscriptions.forEach((subscription) => this.sendSubscribe(subscription));
    if (this.lastSequence === undefined) {
      this.lastSequence = typeof frame['latestSequence'] === 'number' ? frame['latestSequence'] : 0;
    } else {
      this.send({ type: 'resume', fromSequence: this.lastSequence });
    }
    const heartbeat = frame['heartbeatSeconds'];
    this.startPing(
      typeof heartbeat === 'number' && Number.isFinite(heartbeat) && heartbeat > 0
        ? Math.max(heartbeat * 1000, MIN_HEARTBEAT_MS)
        : PING_INTERVAL_MS
    );
    this.setStatus('open');
  }

  private handleEvent(frame: ServerFrame): void {
    const sequence = frame['sequence'];
    const subscriptionId = frame['subscriptionId'];
    const event = frame['event'] as TEvent;
    // A malformed frame is ignored whole: it must not move the resume position.
    if (
      !isSequence(sequence) ||
      typeof subscriptionId !== 'string' ||
      typeof event !== 'object' ||
      event === null
    ) {
      return;
    }
    const subscription = this.subscriptions.get(subscriptionId);
    this.lastSequence = Math.max(this.lastSequence ?? 0, sequence);
    if (!subscription || this.isDuplicate(subscription.id, event.eventId as unknown)) {
      return;
    }
    try {
      subscription.handler({
        sequence,
        subscriptionId: subscription.id,
        event,
      });
    } catch (error) {
      this.emitError(
        new RealtimeError(
          error instanceof Error ? error.message : 'Realtime handler threw',
          'handler_error',
          subscription.id
        )
      );
    }
  }

  /** At-least-once delivery: skip an event already handled for this subscription. */
  private isDuplicate(subscriptionId: string, eventId: unknown): boolean {
    // Without a string `eventId` there is nothing to dedupe on: deliver instead of dropping every later event.
    if (typeof eventId !== 'string') {
      return false;
    }
    const key = `${subscriptionId}:${eventId}`;
    if (this.seen.has(key)) {
      return true;
    }
    this.seen.add(key);
    if (this.seen.size > DEDUPE_CAPACITY) {
      this.seen.delete(this.seen.values().next().value as string);
    }
    return false;
  }

  private handleResumeGap(frame: ServerFrame): void {
    const { fromSequence, earliestSequence, latestSequence } = frame;
    if (
      !isSequence(fromSequence) ||
      !isSequence(latestSequence) ||
      !(earliestSequence === null || isSequence(earliestSequence))
    ) {
      return;
    }
    const gap: RealtimeResumeGap = {
      action: 'refresh_via_rest',
      fromSequence,
      earliestSequence,
      latestSequence,
    };
    // The app reloads state now; later resumes start from the live position.
    this.lastSequence = Math.max(this.lastSequence ?? 0, gap.latestSequence);
    this.gapListeners.forEach((listener) => listener(gap));
  }

  private handleServerError(frame: ServerFrame): void {
    const code = String(frame['code']);
    const requestId = typeof frame['requestId'] === 'string' ? frame['requestId'] : undefined;
    const rejected = requestId !== undefined && this.subscriptions.has(requestId);
    this.emitError(new RealtimeError(String(frame['message'] ?? code), code, requestId));
    if (rejected && code === 'invalid_subscription') {
      // It would be rejected again on every reconnect.
      this.unsubscribe(requestId);
    }
  }

  private emitError(error: RealtimeError): void {
    this.errorListeners.forEach((listener) => listener(error));
  }

  private sendSubscribe({ id, options }: ActiveSubscription<TEvent, TEventType>): void {
    this.send({
      type: 'subscribe',
      requestId: id,
      subscriptionId: id,
      ...(options.events && { eventTypes: options.events }),
      ...(options.accounts && { accountIds: options.accounts }),
    });
  }

  /** Send now if the one-second window has room, else queue (in order) behind it. */
  private send(message: Record<string, unknown>): void {
    if (!this.socket) {
      return;
    }
    if (this.outbox.length === 0 && this.windowWait() === 0) {
      this.write(message);
      return;
    }
    this.outbox.push(message);
    this.scheduleDrain();
  }

  /** Milliseconds until a frame may be sent without exceeding the per-second limit. */
  private windowWait(): number {
    if (this.sentAt.length < this.rateLimit) {
      return 0;
    }
    const oldest = this.sentAt[this.sentAt.length - this.rateLimit]!;
    return Math.max(oldest + 1000 + PACING_MARGIN_MS - Date.now(), 0);
  }

  private write(message: Record<string, unknown>): void {
    this.sentAt.push(Date.now());
    this.sentAt.splice(0, Math.max(this.sentAt.length - this.rateLimit, 0));
    this.socket?.send(JSON.stringify(message));
  }

  private scheduleDrain(): void {
    if (this.drainTimer || this.outbox.length === 0) {
      return;
    }
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null;
      while (this.outbox.length > 0 && this.windowWait() === 0) {
        this.write(this.outbox.shift()!);
      }
      this.scheduleDrain();
    }, this.windowWait());
  }

  private clearOutbox(): void {
    this.outbox = [];
    this.sentAt = [];
    if (this.drainTimer) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
  }

  private startPing(intervalMs: number): void {
    this.stopPing();
    this.pendingPings = 0;
    this.pingTimer = setInterval(() => {
      if (this.pendingPings >= MAX_MISSED_PONGS) {
        this.scheduleReconnect(false);
        return;
      }
      this.pendingPings++;
      this.send({ type: 'ping' });
    }, intervalMs);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
