/** Fresh `Idempotency-Key` for an order command (UUID v4). Reuse the same key when retrying a command yourself. */
export { generateRequestId as newIdempotencyKey } from '../utils/request-id';
