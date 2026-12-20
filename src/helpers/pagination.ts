/**
 * Generic auto-pagination over any generated list call.
 *
 * `paginate` takes a closure that fetches ONE page (any generated list operation: its axios
 * response or its envelope) and lazily yields rows. Rows come from the envelope's
 * `success.data`, paging metadata from `success.meta` (`has_more`, `next_page_token`,
 * `next_offset`).
 */

import { FinaticApiError } from './errors';
import {
  envelopeError,
  envelopeTraceId,
  readEnvelope,
  successMeta,
  type EnvelopeInput,
} from './envelope';

/** Cursor handed to the page fetcher: `pageToken` in token mode, `offset` in offset mode. */
export interface PageCursor {
  pageToken?: string;
  offset?: number;
}

export interface PaginateOptions {
  /** `token` (default) follows `meta.next_page_token`; `offset` follows `meta.next_offset`. */
  mode?: 'token' | 'offset';
  /** Start after this token (token mode). */
  pageToken?: string;
  /** Start at this offset (offset mode). */
  offset?: number;
  /**
   * Resource name for the error text: failures read `Listing <label> failed: <code>: <message>`.
   */
  label?: string;
}

/**
 * Yield every row of a paged list call. Stops when `has_more` is false, the next token is empty or
 * repeated, or the next offset does not advance. An API error on any page throws
 * {@link FinaticApiError}.
 *
 * @example
 * ```typescript-server
 * for await (const order of paginate((c) => finatic.accountsApi.listOrders({ accountId, ...c }))) {
 *   console.log(order);
 * }
 * ```
 */
export async function* paginate<Row = unknown>(
  fetchPage: (cursor: PageCursor) => Promise<EnvelopeInput>,
  options: PaginateOptions = {}
): AsyncGenerator<Row, void, undefined> {
  const offsetMode = options.mode === 'offset';
  let pageToken = options.pageToken;
  let offset = options.offset;
  for (;;) {
    const page = readEnvelope(
      await fetchPage({
        ...(pageToken !== undefined ? { pageToken } : {}),
        ...(offset !== undefined ? { offset } : {}),
      })
    );
    const failure = envelopeError(page);
    if (failure) {
      const error = FinaticApiError.fromV1Error(failure, envelopeTraceId(page));
      if (options.label) {
        error.message = `Listing ${options.label} failed: ${failure.code}: ${failure.message}`;
      }
      throw error;
    }
    const rows = page?.success?.data;
    for (const row of Array.isArray(rows) ? rows : []) {
      yield row as Row;
    }
    const meta = successMeta(page);
    if (!meta.has_more) {
      return;
    }
    if (offsetMode) {
      const next = meta.next_offset;
      if (typeof next !== 'number' || next <= (offset ?? 0)) {
        return;
      }
      offset = next;
    } else {
      const next = meta.next_page_token;
      if (typeof next !== 'string' || next.length === 0 || next === pageToken) {
        return;
      }
      pageToken = next;
    }
  }
}
