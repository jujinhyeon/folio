import type { PublicSiteInfo } from '@shared/contracts';
import { ApiError } from '../api';

/** The server refused the content itself. A dropped connection or a server fault says nothing about it. */
export function isRefusal(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

/**
 * What a public page may draw from a query. A blog can withdraw a post at any time, so its cached answer waits for the
 * first answer after the mount. A later recheck (the tab gets the focus) keeps what is on screen until the server
 * refuses it, so the reader keeps their place.
 */
export function confirmedData<T>(
  site: Pick<PublicSiteInfo, 'postSlugs'>,
  query: { data: T | undefined; error: unknown; isFetchedAfterMount: boolean },
): T | undefined {
  if (query.error && isRefusal(query.error)) return undefined;
  if (site.postSlugs && !query.isFetchedAfterMount) return undefined;
  return query.data;
}
