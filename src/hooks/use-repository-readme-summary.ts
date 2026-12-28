import { useNetInfo } from '@react-native-community/netinfo';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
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

/** Share the polling budget across views of one viewer, project and content version. */
export function useRepositoryReadmeSummary(
  repository: SummaryTarget | undefined,
  active = true,
  prepareNext = false,
) {
  const { user } = useAuth();
  const focused = useIsFocused();
  const foreground = useSyncExternalStore(watchActivity, inForeground, serverSnapshot);
  const network = useNetInfo();
  const online = network.isConnected !== false && network.isInternetReachable !== false;
  const metered = network.details?.isConnectionExpensive === true;
  const available = focused && foreground && online && repository?.hasReadme !== false
    && Boolean(repository?.id && user?.user_id);
  const generation = authSessionLifecycle.currentGeneration();
  const initialDigest = resolveReadmeDigest(repository?.readmeDigest, undefined, repository?.contentVersion);
  const visible = active && available;
  const candidate = prepareNext && !active && available && !metered && !initialDigest ? repository?.id : undefined;
  const [prepared, setPrepared] = useState<string>();
  useEffect(() => {
    if (!candidate) return;
    const timer = setTimeout(() => setPrepared(candidate), 150);
    return () => {
      clearTimeout(timer);
      setPrepared(undefined);
    };
  }, [candidate]);
  const enabled = visible || Boolean(candidate && prepared === candidate);
  const query = useQuery<RepositoryReadmeSummary>({
    queryKey: readmeSummaryQueryKey(user?.user_id, repository?.id, repository?.contentVersion),
    enabled,
    // Detaching the last observer aborts obsolete requests even if FlatList retains the card.
    subscribed: enabled,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!repository?.id || !user?.user_id) throw new Error('Sign in to read repository summaries.');
      return fetchRepositoryReadmeSummary(repository.id, user.user_id, signal);
    },
    initialData: initialDigest
      ? { status: 'ready', content_version: initialDigest.content_version, summary: initialDigest }
      : undefined,
    retry: visible && !metered ? 1 : false,
    refetchInterval: ({ state }) => {
      if (!visible || metered || state.status !== 'success') return false;
      // An excerpt is already readable. Revalidate on future visits instead of polling pending jobs.
      if (state.data?.excerpt && state.data.content_version === repository?.contentVersion && state.data.status === 'pending') return false;
      if (state.data?.status !== 'pending' && state.data?.status !== 'processing') return false;
      // TanStack keeps this count on the cached query, even across card remounts.
      return state.dataUpdateCount === 1 ? 5_000 : state.dataUpdateCount === 2 ? 15_000 : false;
    },
  });
  const pending = query.data?.status === 'pending' || query.data?.status === 'processing';
  return {
    ...query,
    pending,
    canCheck: visible && !query.isFetching && !(query.data?.excerpt && query.data.content_version === repository?.contentVersion)
      && (pending || query.isError || query.data?.status === 'failed'),
    digest: resolveReadmeDigest(initialDigest, query.data, repository?.contentVersion),
  };
}
