/**
 * Realtime WebSocket client: one shared socket per `finatic.v1` instance.
 *
 * The client itself is shared with the other TypeScript SDK (src/core/realtime/client.ts); this adapter
 * binds the event types and passes what is specific to the server SDK: how a failed ticket request exposes
 * its HTTP status (typed API error or axios-style error), the no-WebSocket message, the `status` accessor and
 * a public `close()`. Uses the global `WebSocket` (Node 22+) or an injected `ws`-compatible constructor.
 */

import { RealtimeClientCore } from '../core/realtime/client';
import type {
  RealtimeClientOptions,
  RealtimeEvent,
  RealtimeEventType,
  RealtimeHandler,
  RealtimeStatus,
  RealtimeSubscribeOptions,
  RealtimeSubscription,
} from './types';

export {
  BACKOFF_BASE_MS,
  BACKOFF_MAX_MS,
  MAX_MISSED_PONGS,
  PING_INTERVAL_MS,
} from '../core/realtime/client';

/** HTTP status behind a failed ticket request (typed API error or axios-style error). */
function ticketFailureStatus(error: unknown): number | undefined {
  const record = error as { status?: unknown; response?: { status?: unknown } } | null;
  const status = record?.status ?? record?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** See the file comment. Get one with `finatic.v1.realtime()`. */
export class RealtimeClient extends RealtimeClientCore<RealtimeEvent, RealtimeEventType> {
  constructor(options: RealtimeClientOptions) {
    super(options, {
      ticketFailureStatus,
      noWebSocketMessage:
        'No WebSocket implementation available: use Node 22+ or pass { WebSocket } from the "ws" package',
    });
  }

  /**
   * Subscribe to events for the signed-in end user. `events` and `accounts`
   * are optional filters (omitted = all). Opens the socket if it is not open.
   */
  override subscribe(
    options: RealtimeSubscribeOptions,
    handler: RealtimeHandler
  ): RealtimeSubscription {
    return super.subscribe(options, handler);
  }

  /** `idle`, `connecting`, `open`, `reconnecting`, `closed` or `error`. */
  get status(): RealtimeStatus {
    return this.state;
  }

  /** Close the socket and drop every subscription. */
  override close(): void {
    this.subscriptions.clear();
    super.close();
  }
}
