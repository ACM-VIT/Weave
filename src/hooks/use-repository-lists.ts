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
      if (!token) throw new Error('Sign in to manage repository Lists.');
      const lists = await getRepositoryLists(repoId, token, signal);
      authSessionLifecycle.assertCurrent(generation);
      return lists;
    },
    staleTime: 30_000,
    gcTime: 60_000,
  };
}
