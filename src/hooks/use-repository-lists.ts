import { assertTokenOwner } from '@/api/access-token-owner';
import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getRepositoryLists, repositoryListsQueryKey } from '@/api/lists';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { getItemAsync } from '@/utils/storage';

/** Complete, account-scoped membership data requested when the picker opens. */
export function repositoryListsQueryOptions(repoId: string | undefined, viewer: string | undefined) {
  const generation = authSessionLifecycle.currentGeneration();
  return {
    queryKey: repositoryListsQueryKey(repoId, viewer),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!repoId || !viewer) throw new Error('Sign in to manage repository Lists.');
      const token = await getItemAsync('access_token');
      authSessionLifecycle.assertCurrent(generation);
      assertTokenOwner(token, viewer);
      const lists = await getRepositoryLists(repoId, token, signal);
      authSessionLifecycle.assertCurrent(generation);
      return lists;
    },
    staleTime: 30_000,
    gcTime: 60_000,
  };
}

/** Only a touch on Save starts this work. Once mounted, the picker owns its request. */
export function usePrepareRepositoryLists(repoId: string, viewer: string | undefined, active: boolean) {
  const client = useQueryClient();
  const generation = authSessionLifecycle.currentGeneration();
  const pending = useRef<readonly unknown[] | null>(null);
  useEffect(() => () => {
    const queryKey = pending.current;
    pending.current = null;
    if (queryKey && client.getQueryCache().find({queryKey, exact: true})?.getObserversCount() === 0) {
      void client.cancelQueries({queryKey, exact: true});
    }
  }, [active, client, generation, repoId, viewer]);

  return () => {
    if (!active || !viewer || !authSessionLifecycle.isCurrent(generation)) return;
    const options = repositoryListsQueryOptions(repoId, viewer);
    pending.current = options.queryKey;
    void client.prefetchQuery({ ...options, retry: false });
  };
}
