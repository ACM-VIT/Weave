import { useNetInfo } from '@react-native-community/netinfo';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { fetchRepositoryReadmeSummary, type RepositoryReadmeSummary } from '@/api/repositories';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { readmeSummaryQueryKey, resolveReadmeDigest, type ReadmeDigest } from '@/models/readme-digest';
import { useAuth } from '@/store/AuthContext';

function watchActivity(notify: () => void) {
  const subscription = AppState.addEventListener('change', notify);
  return () => subscription.remove();
}
const inForeground = () => AppState.currentState === 'active';
const serverSnapshot = () => false;

type SummaryTarget = { id: string; contentVersion?: number | null; readmeDigest?: ReadmeDigest | null; hasReadme?: boolean };

function summaryOptions(viewer: string | undefined, id: string | undefined, version: number | null | undefined, generation: number) {
  return {
    queryKey: readmeSummaryQueryKey(viewer, id, version),
    staleTime: 60_000,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!id || !viewer) throw new Error('Sign in to read repository summaries.');
      return fetchRepositoryReadmeSummary(id, viewer, signal);
    },
  };
}

/** Only the next card gets a speculative request. Never poll or retry it offscreen. */
export function usePrepareNextReadmeSummary(repository: SummaryTarget | undefined) {
  const client = useQueryClient();
  const viewer = useAuth().user?.user_id;
  const generation = authSessionLifecycle.currentGeneration();
  const { id, contentVersion, readmeDigest, hasReadme } = repository ?? {};
  useEffect(() => {
    if (!viewer || !id || hasReadme === false || resolveReadmeDigest(readmeDigest, undefined, contentVersion)) return;
    // Let rapid swipes cancel the lookahead without delaying the visible card.
    const timer = setTimeout(() => {
      if (!authSessionLifecycle.isCurrent(generation)) return;
      void client.prefetchQuery({ ...summaryOptions(viewer, id, contentVersion, generation), retry: false });
    }, 150);
    return () => clearTimeout(timer);
  }, [client, viewer, generation, id, contentVersion, readmeDigest, hasReadme]);
}

/** Share the polling budget across views of one viewer, project and content version. */
export function useRepositoryReadmeSummary(
  repository: SummaryTarget | undefined,
  active = true,
) {
  const { user } = useAuth();
  const focused = useIsFocused();
  const foreground = useSyncExternalStore(watchActivity, inForeground, serverSnapshot);
  const network = useNetInfo();
  const online = network.isConnected !== false && network.isInternetReachable !== false;
  const metered = network.details?.isConnectionExpensive === true;
  const enabled = active && focused && foreground && online && repository?.hasReadme !== false
    && Boolean(repository?.id && user?.user_id);
  const generation = authSessionLifecycle.currentGeneration();
  const initialDigest = resolveReadmeDigest(repository?.readmeDigest, undefined, repository?.contentVersion);
  const query = useQuery<RepositoryReadmeSummary>({
    ...summaryOptions(user?.user_id, repository?.id, repository?.contentVersion, generation),
    enabled,
    initialData: initialDigest
      ? { status: 'ready', content_version: initialDigest.content_version, summary: initialDigest }
      : undefined,
    retry: metered ? false : 1,
    refetchInterval: ({ state }) => {
      if (!enabled || metered || state.status !== 'success') return false;
      if (state.data?.status !== 'pending' && state.data?.status !== 'processing') return false;
      // TanStack keeps this count on the cached query, even across card remounts.
      return state.dataUpdateCount === 1 ? 5_000 : state.dataUpdateCount === 2 ? 15_000 : false;
    },
  });
  const pending = query.data?.status === 'pending' || query.data?.status === 'processing';
  return {
    ...query,
    pending,
    canCheck: enabled && !query.isFetching && (pending || query.isError || query.data?.status === 'failed'),
    digest: resolveReadmeDigest(initialDigest, query.data, repository?.contentVersion),
  };
}
