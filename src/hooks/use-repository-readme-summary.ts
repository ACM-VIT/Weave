import { useNetInfo } from '@react-native-community/netinfo';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { accessTokenOwner } from '@/api/access-token-owner';
import { fetchRepositoryReadmeSummary, type RepositoryReadmeSummary } from '@/api/repositories';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { readmeSummaryQueryKey, resolveReadmeDigest, type ReadmeDigest } from '@/models/readme-digest';
import { useAuth } from '@/store/AuthContext';
import { getStorageItem } from '@/utils/storage';

function watchActivity(notify: () => void) {
  const subscription = AppState.addEventListener('change', notify);
  return () => subscription.remove();
}
const inForeground = () => AppState.currentState === 'active';
const serverSnapshot = () => false;

/** Share the polling budget across views of one viewer, project and content version. */
export function useRepositoryReadmeSummary(
  repository: { id: string; contentVersion?: number | null; readmeDigest?: ReadmeDigest | null; hasReadme?: boolean } | undefined,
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
    queryKey: readmeSummaryQueryKey(user?.user_id, repository?.id, repository?.contentVersion),
    enabled,
    initialData: initialDigest
      ? { status: 'ready', content_version: initialDigest.content_version, summary: initialDigest }
      : undefined,
    staleTime: 60_000,
    retry: metered ? false : 1,
    refetchInterval: ({ state }) => {
      if (!enabled || metered || state.status !== 'success') return false;
      if (state.data?.status !== 'pending' && state.data?.status !== 'processing') return false;
      // TanStack keeps this count on the cached query, even across card remounts.
      return state.dataUpdateCount === 1 ? 5_000 : state.dataUpdateCount === 2 ? 15_000 : false;
    },
    queryFn: async ({ signal }) => {
      const token = await getStorageItem('access_token');
      authSessionLifecycle.assertCurrent(generation);
      if (!token || !repository?.id || accessTokenOwner(token) !== user?.user_id) {
        throw new Error('Sign in to read repository summaries.');
      }
      return fetchRepositoryReadmeSummary(repository.id, token, signal);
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
