import type { FDXWebhookPayload } from '../openapi/models/fdxwebhook-payload';

/**
 * Realtime types (beta: realtime is rolling out and may not be enabled on
 * every environment yet).
 */

/** Event types delivered over realtime: the public webhook catalog. */
export type RealtimeEventType = FDXWebhookPayload['eventType'];

/** The exact webhook body for the event (`schemaVersion: "v1"`). */
export type RealtimeEvent = FDXWebhookPayload;

/** Connection state: `idle` until the first subscription, `error` after a close that is not retried. */
export type RealtimeStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

/** Filters for one `subscribe()` call. */
export interface RealtimeSubscribeOptions {
  /** Event types to receive. Omitted = all. Sent as `eventTypes`. */
  events?: RealtimeEventType[];
  /** Granted account ids to receive events for. Omitted = all granted. Sent as `accountIds`. */
  accounts?: string[];
}

/** One delivered frame: the event plus where it sits in the stream. */
export interface RealtimeMessage {
  /** Position in your scope's event stream; strictly increasing, with gaps. */
  sequence: number;
  /** The `id` of the subscription that matched. */
  subscriptionId: string;
  event: RealtimeEvent;
}

/** Called for each event. Deduped per subscription by `event.eventId`. */
export type RealtimeHandler = (message: RealtimeMessage) => void;

/** Returned by `subscribe()`. */
export interface RealtimeSubscription {
  readonly id: string;
  /** Stops this subscription; the socket closes with the last one. */
  unsubscribe(): void;
}

/**
 * The server could not replay everything since the last processed sequence.
 * Live delivery continues; reload accounts, balances, positions and orders
 * through the REST API.
 */
export interface RealtimeResumeGap {
  action: 'refresh_via_rest';
  fromSequence: number;
  /** Oldest sequence the server still holds; `null` when it holds none. */
  earliestSequence: number | null;
  latestSequence: number;
}

/** Failure reported by the realtime client (fatal close, server error frame). */
export class RealtimeError extends Error {
  constructor(
    message: string,
    readonly code?: string | number,
    readonly subscriptionId?: string
  ) {
    super(message);
    this.name = 'RealtimeError';
  }
}

/** A one-time WebSocket ticket from ``finatic.realtimeApi.createRealtimeTicket()``. Valid for 30 seconds. */
export interface RealtimeTicket {
  ticket: string;
  url: string;
  expiresAt: string;
}

/** The subset of the WebSocket API the client uses (Node global `WebSocket`, `ws`). */
export interface RealtimeSocket {
  // Event params are `any` so the DOM `WebSocket` type is assignable.
  onmessage: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type RealtimeSocketConstructor = new (url: string) => RealtimeSocket;

/** Options for constructing a `RealtimeClient`; `finatic.realtime()` fills in `getTicket`. */
export interface RealtimeClientOptions {
  /** Fetches a fresh one-time ticket; called on every connect. */
  getTicket: () => Promise<RealtimeTicket>;
  /** WebSocket constructor. Defaults to the global `WebSocket` (Node 22+); inject `ws` on older Node. */
  WebSocket?: RealtimeSocketConstructor;
}
