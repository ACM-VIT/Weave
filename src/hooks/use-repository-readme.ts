import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchRepositoryMetadata, fetchRepositoryReadme } from '@/api/repositories';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { repositoryDetailQueryKey, repositoryMetadataQueryKey, repositoryReadmeMetadataQueryKey, repositoryReadmeQueryKey, type RepositoryDetail, type RepositoryReadmeDocument, type RepositoryReadmeMetadata } from '@/models/repository';
import { useAuth } from '@/store/AuthContext';

function identified(repository: Pick<RepositoryDetail,'contentVersion'|'contentHash'> | undefined): repository is {contentVersion:number;contentHash:string} {
  return Boolean(repository && Number.isInteger(repository.contentVersion) && repository.contentVersion! > 0 && repository.contentHash);
}

function readmeMetadata(repository: RepositoryDetail): RepositoryReadmeMetadata {
  return {id:repository.id,fullName:repository.fullName,githubUrl:repository.githubUrl,
    contentVersion:repository.contentVersion,contentHash:repository.contentHash,hasReadme:repository.hasReadme,
    readmeSourcePath:repository.readmeSourcePath,readmeDefaultBranch:repository.readmeDefaultBranch,readmeBaseUrl:repository.readmeBaseUrl};
}

/** A short-lived observer shares the reader's in-flight fetch. Detaching the last
 * observer cancels the request, including when the viewer scrolls past a row. */
export function WarmReadme({ repository, delay }: { repository: RepositoryDetail; delay: number }) {
  const { user } = useAuth();
  const viewer = user?.user_id;
  const generation = authSessionLifecycle.currentGeneration();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setReady(true), delay);
    return () => clearTimeout(timer);
  }, [delay, ready]);
  useQuery({
    queryKey: repositoryReadmeQueryKey(repository.id, viewer, repository.contentVersion),
    enabled: Boolean(ready && viewer && identified(repository)),
    subscribed: ready,
    staleTime: Infinity,
    gcTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!viewer || !identified(repository)) throw new Error('Missing README identity.');
      const body = await fetchRepositoryReadme(repository.id, repository.contentVersion, repository.contentHash, viewer, signal);
      authSessionLifecycle.assertCurrent(generation);
      return body;
    },
  });
  return null;
}

/** One immutable document cache shared by original README and summary media. No viewer-state writes. */
export function useRepositoryReadme(repository: RepositoryDetail | undefined, active: boolean) {
  const {user} = useAuth();
  const viewer = user?.user_id;
  const client = useQueryClient();
  const generation = authSessionLifecycle.currentGeneration();
  const scope = `${viewer ?? ''}:${repository?.id ?? ''}:${generation}`;
  const refresh = useRef({scope, used:false});
  useLayoutEffect(() => { refresh.current = {scope,used:false}; }, [active,scope]);
  const currentViewer = () => {
    authSessionLifecycle.assertCurrent(generation);
    if (!viewer) throw new Error('Your session has expired. Please sign in again.');
    return viewer;
  };
  const loadMetadata = async (signal?: AbortSignal) => {
    const value = await fetchRepositoryMetadata(repository!.id, currentViewer(), signal);
    authSessionLifecycle.assertCurrent(generation);
    // Older servers ignore the metadata projection and return the full body.
    // Seed only its verified immutable document, never viewer state or an
    // unversioned inline feed body. Keep the metadata cache identity-only.
    if (value.readmeFull && identified(value)) {
      client.setQueryData<RepositoryReadmeDocument>(repositoryReadmeQueryKey(value.id,viewer,value.contentVersion), {
        ...readmeMetadata(value),contentVersion:value.contentVersion,contentHash:value.contentHash,
        readmeFull:value.readmeFull,hasReadme:true,
      });
    }
    return value;
  };
  const metadataKey = repositoryReadmeMetadataQueryKey(repository?.id ?? '',viewer);
  const existingMetadataKey = repositoryMetadataQueryKey(repository?.id ?? '',viewer);
  const metadata = useQuery<RepositoryReadmeMetadata>({queryKey:metadataKey,
    enabled:Boolean(active && viewer && repository && !identified(repository) && !repository.readmeFull),
    queryFn:async({signal})=>readmeMetadata(await loadMetadata(signal)),staleTime:60_000,retry:false,
    initialData:()=>{
      authSessionLifecycle.assertCurrent(generation);
      const current=client.getQueryData<RepositoryDetail>(existingMetadataKey);
      return current && current.id===repository?.id ? readmeMetadata(current) : undefined;
    }});
  // A version-conflict refresh uses an identity-only cache, never the viewer-state cache.
  const refreshed = metadata.data && repository && (!identified(repository) || (metadata.data.contentVersion ?? 0) > repository.contentVersion)
    ? {...repository,...metadata.data,readmeFull:null} : repository;
  const source = refreshed;
  const identity = identified(source) ? source : undefined;
  const inline = source?.readmeFull ? source : undefined;
  const document = useQuery<RepositoryReadmeDocument>({
    queryKey:repositoryReadmeQueryKey(repository?.id ?? '',viewer,identity?.contentVersion),
    enabled:Boolean(active && viewer && identity && !inline && source?.hasReadme !== false),staleTime:Infinity,retry:false,
    initialData:() => {
      authSessionLifecycle.assertCurrent(generation);
      if (!identity) return undefined;
      const full = inline ?? client.getQueryData<RepositoryDetail>(repositoryDetailQueryKey(identity.id,viewer));
      return full?.readmeFull && full.contentVersion === identity.contentVersion && full.contentHash === identity.contentHash
        ? {id:full.id,fullName:full.fullName,githubUrl:full.githubUrl,readmeFull:full.readmeFull,
          readmeSourcePath:full.readmeSourcePath,readmeDefaultBranch:full.readmeDefaultBranch,readmeBaseUrl:full.readmeBaseUrl,
          contentVersion:identity.contentVersion,contentHash:identity.contentHash,hasReadme:true} : undefined;
    },
    queryFn:async({signal})=>{
      const value = await fetchRepositoryReadme(identity!.id,identity!.contentVersion,identity!.contentHash,currentViewer(),signal);
      authSessionLifecycle.assertCurrent(generation);
      return value;
    },
  });
  // The warm observer may own the shared request. Recover in the open reader
  // regardless of which observer started it, once per open or explicit retry.
  const conflict = (document.error as {status?: number} | null)?.status === 409;
  const refreshMetadata = metadata.refetch;
  useEffect(() => {
    if (!active || !viewer || !identity || !conflict || document.isFetching
      || refresh.current.scope !== scope || refresh.current.used || !authSessionLifecycle.isCurrent(generation)) return;
    refresh.current.used = true;
    void refreshMetadata({ cancelRefetch: false });
  }, [active, viewer, identity, conflict, document.errorUpdateCount, document.isFetching, scope, generation, refreshMetadata]);
  const missingIdentity = active && !identity && !inline && metadata.isSuccess && !metadata.isFetching
    && source?.hasReadme !== false;
  const error = metadata.error ?? (conflict && metadata.isFetching ? null : document.error) ?? (metadata.isPaused || document.isPaused
    ? new Error('Connect to the internet to load this README.')
    : missingIdentity ? new Error('Could not verify the README version. Try again.') : null);
  const terminalError = [401,403,404,410].includes((error as {status?:number} | null)?.status ?? 0);
  const confirmedAbsence = source?.hasReadme === false;
  const data = terminalError ? undefined : inline ?? document.data ?? (confirmedAbsence ? source : undefined);
  const refetch = () => {
    refresh.current = {scope,used:false};
    if (!identity) return metadata.refetch();
    return client.resetQueries({queryKey:metadataKey,exact:true}).then(() => document.refetch());
  };
  return {data,error,terminalError,isError:Boolean(error),isFetching:metadata.isFetching || document.isFetching,isPending:!error && !data && (metadata.isFetching || document.isFetching),
    refetch};
}
