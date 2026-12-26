import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { CommunityMenu } from '@/components/community-menu';
import { REFERENCE_THEME as theme } from '@/constants/theme';
import { router, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';

import {
  getPublicUserProfile,
  getPublicUserBoardsPage,
  type PublicUserProfile,
} from '@/api/profile';
import {
  getSocialProfilePage,
  type SocialProfilePage,
} from '@/api/social-profiles';
import { ConnectionSheet, type ConnectionType } from '@/components/connection-sheet';
import {
  OtherUserProfile,
  type OtherUserProfileData,
} from '@/components/other-user-profile';
import type { RepositoryDetail } from '@/models/repository';
import { useAuth } from '@/store/AuthContext';
import {
  followStateQueryKey,
  getProfileFollowIdentity,
} from '@/utils/follow-state';
import { getStorageItem } from '@/utils/storage';
import { repositoryHref } from '@/utils/repository-links';
import { mapRepositoryList } from '@/utils/repository-mapper';

type ProfilePage = { kind: 'user'; data: PublicUserProfile } | { kind: 'profile'; data: SocialProfilePage };

type OtherUserRouteParams = {
  username?: string | string[];
  userId?: string | string[];
  profileId?: string | string[];
};

function firstParam(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
}

export default function OtherUserProfileRoute() {
  const params = useLocalSearchParams<OtherUserRouteParams>();
  const { user } = useAuth();
  const routeUsername = firstParam(params.username).replace(/^@/, '') || 'developer';
  const userId = firstParam(params.userId) || undefined;
  const profileId = firstParam(params.profileId) || undefined;
  return <ProfilePageView key={JSON.stringify([user?.user_id, userId, profileId, routeUsername])}
    viewer={user?.user_id} userId={userId} profileId={profileId} routeUsername={routeUsername} />;
}

function ProfilePageView({ viewer, userId, profileId, routeUsername }: {
  viewer?: string; userId?: string; profileId?: string; routeUsername: string;
}) {
  const queryClient = useQueryClient();
  const [connectionType, setConnectionType] = useState<ConnectionType | null>(null);
  const targetKind = profileId ? 'profile' : userId ? 'user' : 'route';
  const targetId = profileId ?? userId ?? routeUsername;

  const profileKey = ['public-user-profile', viewer, targetKind, targetId] as const;
  const [options, setOptions] = useState<{ subject: string; name: string } | null>(null);
  const [listsRequested, requestLists] = useState(Boolean(userId && !profileId));
  const profileQuery = useInfiniteQuery({
    queryKey: profileKey,
    retry: false,
    enabled: Boolean(viewer) && targetKind !== 'route',
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }): Promise<ProfilePage> => {
      const token = await getStorageItem('access_token');
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      if (userId && !profileId) {
        return {
          kind: 'user' as const,
          data: await getPublicUserProfile(userId, token, signal),
        };
      }
      return {
        kind: 'profile' as const,
        data: await getSocialProfilePage(profileId!, token, { limit: 25, cursor: pageParam }, signal),
      };
    },
    getNextPageParam: (last) => last.kind === 'profile' && last.data.has_more ? last.data.next_cursor ?? undefined : undefined,
    staleTime: 60_000,
  });
  const firstPage = profileQuery.data?.pages[0];
  const listOwner = firstPage?.kind === 'user' ? firstPage.data.user_id : firstPage?.data.claimed_by_user_id;
  const listsQuery = useInfiniteQuery({
    queryKey: ['public-profile-lists', viewer, listOwner],
    enabled: Boolean(viewer && listOwner && listsRequested),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ signal, pageParam }) => {
      const token = await getStorageItem('access_token');
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      return getPublicUserBoardsPage(listOwner!, token, { limit: 25, cursor: pageParam }, signal);
    },
    getNextPageParam: (last) => last.has_more ? last.next_cursor ?? undefined : undefined,
    staleTime: 60_000,
  });

  const profile = useMemo<OtherUserProfileData>(() => {
    const fetchedUser = firstPage?.kind === 'user'
      ? firstPage.data
      : undefined;
    const fetchedProfile = firstPage?.kind === 'profile'
      ? firstPage.data
      : undefined;
    const username = fetchedUser?.username?.trim()
      || fetchedProfile?.username?.trim()
      || fetchedProfile?.handle?.trim()
      || routeUsername;
    // updated_at can move a repository across keyset page boundaries. Keep one
    // canonical card without changing the server cursor or treating a short page as exhaustion.
    const externalRepositories = [...new Map(mapRepositoryList(
      profileQuery.data?.pages.flatMap(page => page.kind === 'profile' ? page.data.repositories : []) ?? [],
    ).map(repository => [repository.id, repository])).values()];
    return {
      userId: fetchedUser?.user_id || fetchedProfile?.claimed_by_user_id || undefined,
      profileId: fetchedProfile?.profile_id || profileId,
      username,
      displayName: fetchedUser?.full_name?.trim()
        || fetchedProfile?.display_name?.trim()
        || username,
      bio: fetchedUser?.bio ?? fetchedProfile?.bio ?? null,
      avatarUrl: fetchedUser?.avatar_url ?? fetchedProfile?.avatar_url ?? null,
      isSelf: fetchedUser?.is_self ?? fetchedProfile?.is_self ?? false,
      isFollowing: fetchedUser?.viewer_follows_user ?? fetchedProfile?.viewer_follows_profile ?? false,
      followStateKnown: Boolean(firstPage),
      stats: {
        likes: fetchedUser?.likes_given_count ?? fetchedProfile?.likes_given_count ?? 0,
        followers: fetchedUser?.followers_count ?? fetchedProfile?.followers_count ?? 0,
        following: fetchedUser?.following_count ?? fetchedProfile?.following_count ?? 0,
      },
      lists: listsQuery.data?.pages.flatMap(page => page.items) ?? [],
      repositories: externalRepositories,
    };
  }, [firstPage, profileQuery.data, listsQuery.data, profileId, routeUsername]);

  const handleFollowingChange = (following: boolean) => {
    if (profileId) {
      queryClient.setQueryData(
        followStateQueryKey(getProfileFollowIdentity(profileId), viewer),
        following,
      );
    }
    if (profile.userId) {
      queryClient.setQueryData(
        followStateQueryKey(getProfileFollowIdentity(null, profile.userId), viewer),
        following,
      );
    }
    queryClient.setQueryData<InfiniteData<ProfilePage>>(profileKey, current => {
      if (!current) return current;
      return { ...current, pages: current.pages.map(page => {
        const field = page.kind === 'user' ? 'viewer_follows_user' : 'viewer_follows_profile';
        if ((page.data as unknown as Record<string, unknown>)[field] === following) return page;
        return { ...page, data: { ...page.data, [field]: following,
          followers_count: Math.max(0, page.data.followers_count + (following ? 1 : -1)),
        }} as ProfilePage;
      }) };
    });
  };

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/home');
  };

  const openRepository = (repository: RepositoryDetail) => {
    router.push(repositoryHref(repository.id));
  };

  // Route labels may come from a stale search page. Only the viewer's live
  // response can establish that a registered profile is still visible.
  const unavailable = [401, 403, 404, 410].includes((profileQuery.error as { status?: number } | null)?.status ?? 0);
  if (unavailable || (targetKind !== 'route' && !firstPage && !options)) {
    return (
      <View style={styles.state}>
        {profileQuery.isLoading ? <ActivityIndicator color={theme.accent} accessibilityLabel="Loading profile" /> : (
          <Text style={styles.message}>{unavailable ? 'This profile is unavailable.' : 'Couldn’t load this profile.'}</Text>
        )}
        {!unavailable && profileQuery.isError && (
          <Pressable accessibilityRole="button" style={styles.button} onPress={() => void profileQuery.refetch()}>
            <Text style={styles.label}>Try again</Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" style={styles.button} onPress={goBack}>
          <Text style={styles.label}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <>
      {viewer && options && <CommunityMenu viewer={viewer} subject={options.subject}
        name={options.name} target={{ kind: 'profile', id: options.subject }} onClose={() => setOptions(null)}
        onBlocked={() => { setOptions(null); goBack(); }} />}
      {firstPage || targetKind === 'route' ? <OtherUserProfile
        key={profile.profileId || profile.userId || profile.username}
        loading={profileQuery.isLoading}
        followStateUpdatedAt={profileQuery.dataUpdatedAt || undefined}
        onBack={goBack}
        onOptions={viewer && firstPage && profile.userId && !profile.isSelf
          ? () => setOptions({ subject: profile.userId!, name: profile.displayName || profile.username })
          : undefined}
        onFollowersPress={profile.userId ? () => setConnectionType('followers') : undefined}
        onFollowingPress={profile.userId ? () => setConnectionType('following') : undefined}
        onFollowError={(error) => Alert.alert('Follow failed', error.message)}
        onFollowingChange={handleFollowingChange}
        onListsOpen={() => requestLists(true)}
        listsPage={{
          loading: listsRequested && (profileQuery.isLoading || (Boolean(listOwner) && listsQuery.isFetching)),
          error: listsRequested && (profileQuery.isError || (Boolean(listOwner) && listsQuery.isError)),
          hasMore: listsQuery.hasNextPage,
          onLoadMore: () => { if (!listsQuery.isFetching) void listsQuery.fetchNextPage(); },
          onRetry: () => { if (profileQuery.isError) void profileQuery.refetch();
            else void (listsQuery.isFetchNextPageError ? listsQuery.fetchNextPage() : listsQuery.refetch()); },
        }}
        repositoriesPage={{
          loading: profileQuery.isFetching,
          error: profileQuery.isError,
          hasMore: profileQuery.hasNextPage,
          onLoadMore: () => { if (!profileQuery.isFetching) void profileQuery.fetchNextPage(); },
          onRetry: () => { void (profileQuery.isFetchNextPageError ? profileQuery.fetchNextPage() : profileQuery.refetch()); },
        }}
        onListPress={(id) => {
          const list = profile.lists.find(item => item.id === id);
          if (list) router.push({ pathname: '/board', params: {
            boardId: list.id, boardName: list.name, boardDescription: list.description ?? '',
          }});
        }}
        onRepositoryPress={openRepository}
        profile={profile}
      /> : null}
      <ConnectionSheet
        onClose={() => setConnectionType(null)}
        onFollowingCountChange={() => {}}
        onRepositoryPress={(href) => router.push(href)}
        type={connectionType ?? 'followers'}
        userId={profile.userId}
        username={profile.username}
        visible={connectionType !== null}
      />
    </>
  );
}

const styles = StyleSheet.create({
  state: { flex: 1, backgroundColor: theme.canvas, justifyContent: 'center', alignItems: 'center', gap: 12, padding: 24 },
  message: { color: theme.text, fontFamily: 'NataSans-SemiBold', fontSize: 18 },
  button: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 20, backgroundColor: theme.surface, borderRadius: 14 },
  label: { fontFamily: 'NataSans-SemiBold', color: theme.accentLight, fontSize: 16 },
});
