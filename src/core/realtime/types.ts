/**
 * Realtime types shared by both TypeScript SDKs (beta: realtime is rolling out and may not be enabled on
 * every environment yet).
 *
 * The event payload (`FDXWebhookPayload`) comes from each SDK's generated API models, so the types that carry
 * it are generic here (`...Of<TEvent>`); each SDK's `src/realtime/types.ts` binds them and re-exports the rest.
 */

/** Connection state: `idle` until the first subscription, `error` after a close that is not retried. */
export type RealtimeStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'error';

/** Filters for one `subscribe()` call, over the event type names `TEventType`. */
export interface RealtimeSubscribeOptionsOf<TEventType extends string = string> {
  /** Event types to receive. Omitted = all. Sent as `eventTypes`. */
  events?: TEventType[];
  /** Granted account ids to receive events for. Omitted = all granted. Sent as `accountIds`. */
  accounts?: string[];
}

/** One delivered frame: the event plus where it sits in the stream. */
export interface RealtimeMessageOf<TEvent> {
  /** Position in your scope's event stream; strictly increasing, with gaps. */
  sequence: number;
  /** The `id` of the subscription that matched. */
  subscriptionId: string;
  event: TEvent;
}

/** Called for each event. Deduped per subscription by `event.eventId`. */
export type RealtimeHandlerOf<TEvent> = (message: RealtimeMessageOf<TEvent>) => void;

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

/** A one-time WebSocket ticket from the realtime ticket endpoint. Valid for 30 seconds. */
export interface RealtimeTicket {
  ticket: string;
  url: string;
  expiresAt: string;
}

/** The subset of the WebSocket API the client uses (the global `WebSocket`, `ws`). */
export interface RealtimeSocket {
  // Event params are `any` so the DOM `WebSocket` type is assignable.
  onopen: ((event: any) => void) | null;
  onmessage: ((event: any) => void) | null;
  onclose: ((event: any) => void) | null;
  /** Optional: the client sets a no-op so an `ws` 'error' event cannot crash the process; `onclose` drives the retry. */
  onerror?: ((event: any) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type RealtimeSocketConstructor = new (url: string) => RealtimeSocket;

/** Options for constructing a `RealtimeClient`; the SDK's `realtime()` fills in `getTicket`. */
export interface RealtimeClientOptions {
  /** Fetches a fresh one-time ticket; called on every connect. */
  getTicket: () => Promise<RealtimeTicket>;
  /** WebSocket constructor. Defaults to the global `WebSocket`; inject `ws` where there is none. */
  WebSocket?: RealtimeSocketConstructor;
}
