import type { FDXWebhookPayload } from '../openapi/models/fdxwebhook-payload';
import type { RealtimeMessageOf, RealtimeSubscribeOptionsOf } from '../core/realtime/types';

/**
 * Realtime types (beta: realtime is rolling out and may not be enabled on
 * every environment yet). The event-independent ones are shared with the other
 * TypeScript SDK (src/core/realtime/types.ts); this file binds the event types.
 */

export { RealtimeError } from '../core/realtime/types';
export type {
  RealtimeClientOptions,
  RealtimeResumeGap,
  RealtimeSocket,
  RealtimeSocketConstructor,
  RealtimeStatus,
  RealtimeSubscription,
  RealtimeTicket,
} from '../core/realtime/types';

/** Event types delivered over realtime: the public webhook catalog. */
export type RealtimeEventType = FDXWebhookPayload['eventType'];

/** The exact webhook body for the event (`schemaVersion: "v1"`). */
export type RealtimeEvent = FDXWebhookPayload;

/** Filters for one `subscribe()` call. */
// An interface (not an alias) so the exported declaration kind stays what it was.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface RealtimeSubscribeOptions extends RealtimeSubscribeOptionsOf<RealtimeEventType> {}

/** One delivered frame: the event plus where it sits in the stream. */
// An interface (not an alias) so the exported declaration kind stays what it was.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface RealtimeMessage extends RealtimeMessageOf<RealtimeEvent> {}

/** Called for each event. Deduped per subscription by `event.eventId`. */
export type RealtimeHandler = (message: RealtimeMessage) => void;
