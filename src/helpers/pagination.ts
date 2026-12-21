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

/** Error code when `has_more` is true but there is no usable next cursor (shared by every Finatic SDK). */
export const PAGINATION_STALLED = 'PAGINATION_STALLED';

/**
 * Yield every row of a paged list call. Stops when `has_more` is false. An API error on any page throws
 * {@link FinaticApiError}, and so does a page the iterator cannot trust: `has_more` with a missing,
 * empty or repeated (seen on any earlier page) token or a next offset that does not advance fails with
 * code `PAGINATION_STALLED` (after the rows already read); `data` that is present but not a list fails
 * with `INVALID_PAGE`. A truncated listing never looks complete.
 *
 * @example
 * ```typescript-server
 * for await (const order of paginate((c) => finatic.accountsApi.listOrders({ accountId, ...c }))) {
 *   console.log(order);
 * }
 * ```
 */
function brokenPage(
  options: PaginateOptions,
  reason: string,
  code: 'INVALID_PAGE' | typeof PAGINATION_STALLED = 'INVALID_PAGE'
): FinaticApiError {
  const prefix = options.label ? `Listing ${options.label} failed` : 'Pagination failed';
  return new FinaticApiError(`${prefix}: ${reason}`, { code });
}

export async function* paginate<Row = unknown>(
  fetchPage: (cursor: PageCursor) => Promise<EnvelopeInput>,
  options: PaginateOptions = {}
): AsyncGenerator<Row, void, undefined> {
  const offsetMode = options.mode === 'offset';
  let pageToken = options.pageToken;
  let offset = options.offset;
  const seenTokens = new Set<string>(pageToken === undefined ? [] : [pageToken]);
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
    if (rows !== undefined && rows !== null && !Array.isArray(rows)) {
      throw brokenPage(options, 'page data is not a list');
    }
    for (const row of rows ?? []) {
      yield row as Row;
    }
    const meta = successMeta(page);
    if (!meta.has_more) {
      return;
    }
    if (offsetMode) {
      const next = meta.next_offset;
      if (typeof next !== 'number' || next <= (offset ?? 0)) {
        throw brokenPage(
          options,
          'has_more is true but next_offset does not advance',
          PAGINATION_STALLED
        );
      }
      offset = next;
    } else {
      const next = meta.next_page_token;
      if (typeof next !== 'string' || next.length === 0) {
        throw brokenPage(
          options,
          'has_more is true but next_page_token is missing',
          PAGINATION_STALLED
        );
      }
      if (seenTokens.has(next)) {
        throw brokenPage(options, 'next_page_token repeats an earlier page', PAGINATION_STALLED);
      }
      seenTokens.add(next);
      pageToken = next;
    }
  }
}
