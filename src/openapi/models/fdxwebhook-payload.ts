/** Curated from the pinned OpenAPI artifact (18-event catalog). */
import type { FDXWebhookPayloadResource } from './fdxwebhook-payload-resource';

/** Documented customer-facing webhook payload envelope. */
export interface FDXWebhookPayload {
  accountId?: string | null;
  companyAccountId: string;
  createdAt: string;
  data?: Record<string, unknown>;
  environment: 'live' | 'sandbox';
  eventId: string;
  eventType:
    | 'account.grant.created'
    | 'account.grant.updated'
    | 'account.grant.revoked'
    | 'account.sync.started'
    | 'account.sync.succeeded'
    | 'account.sync.failed'
    | 'account.balance.updated'
    | 'account.risk.updated'
    | 'account.position.updated'
    | 'account.transaction.created'
    | 'order.created'
    | 'order.updated'
    | 'order.filled'
    | 'order.fill.created'
    | 'order.cancelled'
    | 'order.rejected'
    | 'connection.reauth.required'
    | 'user.merged';
  grantId?: string | null;
  resource: FDXWebhookPayloadResource;
  schemaVersion?: 'v1';
}
