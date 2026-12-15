/**
 * Generic auto-pagination over any v1 list call.
 *
 * `paginate` takes a closure that fetches ONE page (any generated or hand-written list call that
 * returns a `FinaticV1Response<Row[]>`) and lazily yields rows. Rows come from the envelope
 * `data`, paging metadata from `meta` (`has_more`, `next_page_token`, `next_offset`).
 */

import { FinaticApiError } from './errors';
import type { FinaticV1PageMeta, FinaticV1Response } from './wrappers/v1';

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
   * Resource name for the error text: failures read `Listing <label> failed: <code>: <message>`,
   * the wording the per-resource iterators have always used.
   */
  label?: string;
}

type PageResponse<Row> = Pick<FinaticV1Response<Row[]>, 'data' | 'errors' | 'traceId'> & {
  meta?: FinaticV1PageMeta | undefined;
};

/**
 * Yield every row of a paged list call. Stops when `has_more` is false, the next token is empty or
 * repeated, or the next offset does not advance. An API error on any page throws
 * {@link FinaticApiError}.
 *
 * @example
 * ```typescript-server
 * for await (const order of paginate((c) => finatic.v1.listOrders({ accountId, ...c }))) {
 *   console.log(order);
 * }
 * ```
 */
export async function* paginate<Row = unknown>(
  fetchPage: (cursor: PageCursor) => Promise<PageResponse<Row>>,
  options: PaginateOptions = {}
): AsyncGenerator<Row, void, undefined> {
  const offsetMode = options.mode === 'offset';
  let pageToken = options.pageToken;
  let offset = options.offset;
  for (;;) {
    const page = await fetchPage({
      ...(pageToken !== undefined ? { pageToken } : {}),
      ...(offset !== undefined ? { offset } : {}),
    });
    const failure = page.errors[0];
    if (failure) {
      const error = FinaticApiError.fromV1Error(failure, page.traceId);
      if (options.label) {
        error.message = `Listing ${options.label} failed: ${failure.code}: ${failure.message}`;
      }
      throw error;
    }
    for (const row of page.data ?? []) {
      yield row;
    }
    if (!page.meta?.has_more) {
      return;
    }
    if (offsetMode) {
      const next = page.meta.next_offset;
      if (typeof next !== 'number' || next <= (offset ?? 0)) {
        return;
      }
      offset = next;
    } else {
      const next = page.meta.next_page_token;
      if (typeof next !== 'string' || next.length === 0 || next === pageToken) {
        return;
      }
      pageToken = next;
    }
  }
}
