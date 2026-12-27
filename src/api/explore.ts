import type { QueryClient } from '@tanstack/react-query';
import type { TabName } from '../types';
import { getStorageItem } from '../utils/storage';
import type { RepositoryApiPayload } from './repositories';
import { mapRepositoryList } from '@/utils/repository-mapper';
import { assertTokenOwner } from './access-token-owner';
import { apiV2 } from './client';
import { EXPLORE_PAGE_SIZE, getNextExploreOffset, mapTrendingRepository } from './explore-data';
import type { ExploreRepoPage } from './explore-data';

export { EXPLORE_PAGE_SIZE, mergeExplorePages } from './explore-data';
export type { ExploreRepoPage } from './explore-data';

export async function fetchExploreRepos(
  viewer: string | undefined,
  tab: TabName,
  searchQuery: string,
  offset = 0,
  signal?: AbortSignal,
  period?: string,
): Promise<ExploreRepoPage> {
  const token = await getStorageItem('access_token');
  assertTokenOwner(token, viewer);
  const query = searchQuery.trim();
  const path = tab === 'Trending'
    ? `/repositories/trending${period ? `?period=${encodeURIComponent(period)}` : ''}`
    : `/repositories?limit=${EXPLORE_PAGE_SIZE}&offset=${offset}${query ? `&q=${encodeURIComponent(query)}` : ''}`;
  const data = await apiV2<{ items: RepositoryApiPayload[]; period?: string; available_periods?: string[]; captured_at?: string }>(path, { signal }, token);
  const items = tab === 'Trending' ? data.items.map(item => mapTrendingRepository(item, data.period ?? 'daily', data.captured_at ?? null)).filter((item): item is NonNullable<typeof item> => item !== null) : mapRepositoryList(data.items);

  // Offsets count server rows, including entries rejected by normalization.
  const nextOffset = getNextExploreOffset(tab, offset, data.items.length);

  return { items, nextOffset, availablePeriods: data.available_periods, period: data.period };
}

/** Only Trending has a period. Keep the same Latest history across period changes. */
export function exploreBrowseQueryOptions(viewer: string | undefined, tab: TabName, period?: string) {
  return {
    queryKey: ['exploreRepos', viewer, tab, tab === 'Trending' ? period : undefined] as const,
    queryFn: ({pageParam, signal}: {pageParam: number; signal: AbortSignal}) => fetchExploreRepos(viewer, tab, '', pageParam, signal, period),
    initialPageParam: 0,
    getNextPageParam: (page: ExploreRepoPage) => page.nextOffset,
    staleTime: 60_000,
  };
}

/** Start the selected tab on touch-down without replaying a cached page history. */
export async function prepareBrowseTab(client: QueryClient, viewer: string, tab: TabName, period?: string) {
  const options = exploreBrowseQueryOptions(viewer, tab, period);
  // ensureInfiniteQueryData returns even a stale history without refetching
  // its pages. The mounted tab owns retries and user-visible errors.
  await client.ensureInfiniteQueryData({ ...options, retry: false }).catch(() => undefined);
}
