/** Session result type and parsing of `POST /api/v1/session/start` answers. */

import type { SessionResponseData } from '../openapi/models/session-response-data';

export type SessionStartStatus = 'pending' | 'authenticating' | 'active' | 'completed' | 'expired';

const SESSION_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'authenticating',
  'active',
  'completed',
  'expired',
]);

/** Normalized result for every public session-start attempt. */
export interface SessionStartResult {
  success: boolean;
  session_id: string | null;
  company_id: string | null;
  error: string | null;
  status: SessionStartStatus | null;
  user_id: string | null;
  provided_user_id_rejected: boolean;
  portal_connection_management_pending: boolean;
  /** An `active` session carrying the server-authoritative user id; account reads need it. */
  authenticated: boolean;
}

export function failedSessionStart(error: string): SessionStartResult {
  return {
    success: false,
    session_id: null,
    company_id: null,
    error,
    status: null,
    user_id: null,
    provided_user_id_rejected: false,
    portal_connection_management_pending: false,
    authenticated: false,
  };
}

/** Normalize the generated `SessionResponseData`. */
export function sessionStartResult(
  data: Partial<SessionResponseData> | null | undefined
): SessionStartResult {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  const status = text(data?.status);
  const userId = text(data?.user_id);
  return {
    success: true,
    session_id: text(data?.session_id) || null,
    company_id: text(data?.company_id) || null,
    error: null,
    status: SESSION_STATUSES.has(status) ? (status as SessionStartStatus) : null,
    user_id: userId || null,
    provided_user_id_rejected: data?.provided_user_id_rejected === true,
    portal_connection_management_pending: data?.portal_connection_management_pending === true,
    authenticated: status === 'active' && userId !== '',
  };
}
