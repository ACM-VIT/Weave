import { throwIfAborted } from '../../utils/abort-signal';
import { TabScreen } from '@/components/navigation/TabScreen';
import { homeFeedController, homeFeedQueryOptions } from '@/services/homeFeedQuery';
import { rememberRepositoryPreview } from '@/services/repositoryPreview';
import { feedSessions } from '@/api/feed-sessions';
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { getResponsiveContentWidth } from '@/components/responsive-layout';
import type { RepositoryData } from '@/data/repositories';
import { RepositoryFeedItem } from '@/components/home/RepositoryFeedItem';
import { FeedHeader } from '@/components/home/FeedHeader';
import { REFERENCE_THEME } from '@/constants/theme';
import { router, useFocusEffect, type Href } from 'expo-router';
import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import * as SecureStore from '../../utils/storage';
import { feedViewportIds, retainHomeFeedHistory, retainedFeedScrollOffset, shareHomeFeedHistory } from '@/services/feedHistory';
import type { FeedItem } from '@/utils/feed-items';
import { markFeedFirstVisible } from '@/services/feedTiming';
import { profileRepositoryInvalidationFilters } from '@/api/profile-section-queries';
import type { ProfileRepositoryPage } from '@/api/profile-data';
import { subscribeToHomeFeedInvalidations } from '@/utils/home-feed';
import { type ActivityInput } from '@/api/activity';
import { useAuth } from '@/store/AuthContext';
import { getActivityOutbox } from '@/services/activityOutboxClient';
import {
  feedQueryKey as getFeedQueryKey,
  mapFeedRepository,
  patchFeedReaction,
  patchFeedSaved,
} from '@/utils/feed-repository';
import { repositoryHref } from '@/utils/repository-links';
import { shouldPrefetchFeedPage, type FeedPage } from '@/services/feedPagination';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import { createFeedItemMapper } from '@/utils/feed-items';
import NetInfo, { useNetInfo } from '@react-native-community/netinfo';
import { startActivityOutboxLifecycle } from '@/services/activityOutboxLifecycle';
import {
  isRepositoryOptimisticallyLiked,
  optimisticLikeDelta,
  patchProfileLikeOverrides,
  profileLikeOverridesQueryKey,
  settleProfileLikeOverrides,
  type ProfileLikeOverrides,
} from '@/utils/profile-likes';

const WEB_FEED_LIST_STYLE =
  Platform.OS === 'web'
    ? ({ overflowY: 'auto', scrollSnapType: 'y mandatory' } as ViewStyle)
    : null;
const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 50 } as const;
const ACTIVITY_FLUSH_INTERVAL_MS = 8_000;

type Dismissal = {
  feedId: string;
  repository: RepositoryData;
  event: ActivityInput;
  wasLiked: boolean;
  generation: number;
  controller: ReturnType<typeof homeFeedController>;
};

export default function HomeTab() {
  return <TabScreen><HomeScreen /></TabScreen>;
}

function HomeScreen() {
  const {
    user,
    checkOnboardingStatus,
    adjustLikesGivenCount,
    settleLikesGivenCountAdjustments,
  } = useAuth();
  const queryClient = useQueryClient();
  const viewerGeneration = authSessionLifecycle.currentGeneration();

  const network = useNetInfo();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const [focused, setFocused] = useState(false);
  const [appState, setAppState] = useState(AppState.currentState);
  useFocusEffect(useCallback(() => { setFocused(true); return () => setFocused(false); }, []));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', setAppState);
    return () => subscription.remove();
  }, []);
  const active = focused && appState === 'active' && Boolean(user?.user_id) && user?.onboarding_completed === true;
  const expensive = network.details?.isConnectionExpensive === true;
  const activeRef = useRef(active);
  useLayoutEffect(() => { activeRef.current = active; }, [active]);
  const feedQueryKey = useMemo(() => getFeedQueryKey(user?.user_id), [user?.user_id]);
  const listRef = useRef<FlatList<{ feedId: string; repository: RepositoryData }> | null>(null);
  const committedViewerKey = useRef(feedQueryKey);
  const visibleIds = useRef<string[]>([]);
  const retentionPins = useRef<string[]>([]);
  const scrollOffset = useRef(0);
  const committedItems = useRef<FeedItem[]>([]);
  const reduceMotion = useReducedMotion();
  const pendingSkip = useRef<string | null>(null);
  const [dismissal, setDismissal] = useState<Dismissal | null>(null);
  const dismissalRef = useRef<Dismissal | null>(null);
  const controller = homeFeedController(queryClient, user?.user_id ?? '');
  const undo = dismissal?.generation === viewerGeneration && dismissal.controller === controller
    ? dismissal : null;
  useLayoutEffect(() => () => { dismissalRef.current = null; }, [viewerGeneration, controller]);
  useEffect(() => {
    if (!undo || !active) return;
    const timeout = setTimeout(() => {
      if (dismissalRef.current === undo) {
        dismissalRef.current = null;
        setDismissal(null);
      }
    }, 8000);
    return () => clearTimeout(timeout);
  }, [undo, active]);
  const refreshRequest = useRef<AbortController | null>(null);
  const [refreshState, setRefreshState] = useState<{
    key: typeof feedQueryKey;
    generation: number;
    controller: ReturnType<typeof homeFeedController>;
    message?: string;
    ready?: FeedPage;
    refreshing?: boolean;
  }>();
  const refresh = refreshState?.key === feedQueryKey && refreshState.generation === viewerGeneration && refreshState.controller === controller
    ? refreshState : undefined;
  const awaitingPage = Boolean(refresh?.refreshing || refresh?.ready);
  const lastPrefetch = useRef<string | null>(null);
  const progress = useRef({ id: '', at: 0, fast: false, revision: 0 });
  useEffect(() => subscribeToHomeFeedInvalidations(queryClient, feedQueryKey, () => controller.markStale()), [queryClient, feedQueryKey, controller]);
  const activityOutbox = user?.user_id
    ? getActivityOutbox(user.user_id)
    : null;
  const { width, height } = useWindowDimensions();
  const responsiveWidth = getResponsiveContentWidth(width) ?? width;
  const [viewport, setViewport] = useState({
    width: Math.max(Math.min(responsiveWidth, 520), 1),
    height: Math.max(height, 1),
  });
  const pageWidth = viewport.width;
  const pageHeight = viewport.height;
  const committedPageHeight = useRef(pageHeight);
  const flushActivityBatch = useCallback(async () => {
    if (!activityOutbox) return { delivered: 0, invalidatedFeed: false, deferred: false };
    const generation = viewerGeneration;
    authSessionLifecycle.assertCurrent(generation);
    const token = await SecureStore.getItemAsync('access_token');
    authSessionLifecycle.assertCurrent(generation);
    if (!token) return { delivered: 0, invalidatedFeed: false, deferred: true };
    return activityOutbox.flush(token, generation);
  }, [activityOutbox, viewerGeneration]);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isFetching,
    isLoading,
    isError,
    error,
    refetch,
    isRefetching,
  } = useInfiniteQuery({
    ...homeFeedQueryOptions(queryClient, user?.user_id ?? ''),
    structuralSharing: (previous, next) => shareHomeFeedHistory(previous, next, retentionPins.current),
    enabled: active && !offline,
  });

  const feedProjection = useMemo(() => ({
    queryKey: feedQueryKey,
    mapPages: createFeedItemMapper(mapFeedRepository),
  }), [feedQueryKey]);
  const feedItems = useMemo(() => {
    return feedProjection.mapPages(data?.pages);
  }, [data?.pages, feedProjection]);

  useLayoutEffect(() => {
    const previousHeight = committedPageHeight.current;
    committedPageHeight.current = pageHeight;
    if (committedViewerKey.current !== feedQueryKey) {
      committedViewerKey.current = feedQueryKey;
      visibleIds.current = [];
      retentionPins.current = [];
      scrollOffset.current = 0;
      committedItems.current = [];
      pendingSkip.current = null;
      lastPrefetch.current = null;
      progress.current = { id: '', at: 0, fast: false, revision: 0 };
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    } else if (previousHeight !== pageHeight && committedItems.current.length) {
      const index = committedItems.current.findIndex(item => item.feedId === visibleIds.current.at(-1));
      const nearest = Math.round(scrollOffset.current / previousHeight);
      const anchor = index < 0 ? Math.min(committedItems.current.length - 1, nearest) : index;
      scrollOffset.current = anchor * pageHeight;
      retentionPins.current = feedViewportIds(committedItems.current, scrollOffset.current, pageHeight);
      listRef.current?.scrollToOffset({ offset: scrollOffset.current, animated: false });
    }
    const bounded = data ? retainHomeFeedHistory(data, retentionPins.current) : undefined;
    if (bounded && bounded !== data) {
      queryClient.setQueryData(feedQueryKey, bounded);
      return;
    }
    controller.commitPages(data?.pages ?? []);
    const offset = retainedFeedScrollOffset(committedItems.current, feedItems,
      scrollOffset.current, pageHeight, retentionPins.current);
    committedItems.current = feedItems;
    if (offset !== undefined) {
      scrollOffset.current = offset;
      listRef.current?.scrollToOffset({ offset, animated: false });
    }
    retentionPins.current = feedViewportIds(feedItems, scrollOffset.current, pageHeight);
  }, [data, feedItems, pageHeight, feedQueryKey, controller, queryClient]);

  useLayoutEffect(() => {
    const source = pendingSkip.current;
    if (!source) return;
    const index = feedItems.findIndex(item => item.feedId === source);
    if (index < 0 || !active || !visibleIds.current.includes(source)) {
      pendingSkip.current = null;
    } else if (index + 1 < feedItems.length) {
      pendingSkip.current = null;
      listRef.current?.scrollToOffset({ offset: (index + 1) * pageHeight, animated: !reduceMotion });
    } else if (!hasNextPage) {
      pendingSkip.current = null;
    } else if (!offline && !awaitingPage && !isFetching && !isFetchNextPageError) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [active, awaitingPage, feedItems, fetchNextPage, hasNextPage, isFetchNextPageError, isFetching, offline, pageHeight, reduceMotion]);

  const handleQueueActivity = useCallback((repository: RepositoryData, event: ActivityInput, flushNow?: boolean) => {
    if (!authSessionLifecycle.isCurrent(viewerGeneration)) return;
    const source = committedItems.current.find(item => item.repository.id === event.repo_id
      && (item.repository.serveId ?? null) === (event.serve_id ?? null)
      && (item.repository.feedPosition ?? null) === (event.position ?? null));
    const currentLikeOverrides = queryClient.getQueryData<ProfileLikeOverrides>(
      profileLikeOverridesQueryKey(user?.user_id),
    );
    if (source && event.action === 'dislike' && visibleIds.current.includes(source.feedId)) {
      pendingSkip.current = source.feedId;
      const next = {
        feedId: source.feedId, repository, event, controller, generation: viewerGeneration,
        wasLiked: isRepositoryOptimisticallyLiked(currentLikeOverrides, repository),
      };
      dismissalRef.current = next;
      setDismissal(next);
    } else if (event.action === 'undislike' || event.action === 'like' || event.action === 'unlike') {
      if (pendingSkip.current === source?.feedId) pendingSkip.current = null;
      const previous = dismissalRef.current;
      if (previous && previous.repository.id === event.repo_id) {
        // A single like replaces a dislike in SQL and restores the previous count.
        if (event.action === 'undislike' && previous.wasLiked) event = { ...event, action: 'like' };
        dismissalRef.current = null;
        setDismissal(null);
      }
    }
    const likeDelta = optimisticLikeDelta(
      isRepositoryOptimisticallyLiked(currentLikeOverrides, repository),
      event.action,
    );
    queryClient.setQueryData<InfiniteData<FeedPage, string | null>>(
      feedQueryKey,
      (cachedFeed) => patchFeedReaction(cachedFeed, {
        repoId: event.repo_id,
        serveId: event.serve_id,
        position: event.position,
      }, event.action),
    );
    if (!activityOutbox) return;

    const generation = viewerGeneration;
    void activityOutbox.enqueue(event, (queuedActivity) => {
      queryClient.setQueryData<ProfileLikeOverrides>(
        profileLikeOverridesQueryKey(user?.user_id),
        current => patchProfileLikeOverrides(current, repository, event.action, queuedActivity.event_id),
      );
      if (likeDelta) adjustLikesGivenCount(queuedActivity.event_id, likeDelta);
    }).then(async () => {
      if (!authSessionLifecycle.isCurrent(generation)) return;
      if (flushNow || await activityOutbox.pendingCount() >= 10) {
        await flushActivityBatch();
      }
    }).catch(() => undefined); // The owner-bound outbox publishes retained recovery state.
  }, [activityOutbox, adjustLikesGivenCount, controller, feedQueryKey, flushActivityBatch, queryClient, user?.user_id, viewerGeneration]);

  const undoDismissal = () => {
    if (!undo || dismissalRef.current !== undo || !authSessionLifecycle.isCurrent(undo.generation)) return;
    // Preserve the original attribution, but let the outbox mint a fresh ID and occurrence time.
    const { repo_id, serve_id, position, session_id, impression_event_id } = undo.event;
    handleQueueActivity({ ...undo.repository, viewerReaction: 'dislike' }, {
      action: 'undislike', repo_id, serve_id, position, session_id, impression_event_id,
    }, true);
  };

  const handleSavedChange = useCallback((
    repository: RepositoryData,
    saved: boolean,
    saveStateChanged: boolean,
  ) => {
    if (saveStateChanged) controller.markStale();
    queryClient.setQueryData<InfiniteData<FeedPage, string | null>>(
      feedQueryKey,
      (cachedFeed) => patchFeedSaved(cachedFeed, {
        repoId: repository.id,
        serveId: repository.serveId,
        position: repository.feedPosition,
      }, saved),
    );
  }, [feedQueryKey, queryClient, controller]);

  const openOwnerProfile = useCallback((repository: RepositoryData) => {
    const normalizedOwner = repository.owner.trim().toLocaleLowerCase();
    const viewerGithubHandle = typeof user?.github_handle === 'string'
      ? user.github_handle.trim().toLocaleLowerCase()
      : '';
    const claimedOwnerUserId = repository.ownerProfileClaimedUserId ?? repository.ownerUserId;
    const isViewerOwner = claimedOwnerUserId === user?.user_id
      || (!claimedOwnerUserId && Boolean(viewerGithubHandle) && normalizedOwner === viewerGithubHandle);

    if (isViewerOwner) {
      router.push('/(tabs)/profile');
      return;
    }

    router.push({
      pathname: '/user/[username]',
      params: {
        username: repository.owner,
        ...(repository.ownerUserId ? { userId: repository.ownerUserId } : {}),
        ...(repository.ownerProfileId ? { profileId: repository.ownerProfileId } : {}),
        ...(repository.ownerBio ? { bio: repository.ownerBio } : {}),
        isFollowing: String(repository.viewerFollowsOwner === true),
        followStateKnown: String(typeof repository.viewerFollowsOwner === 'boolean'),
      },
    } as unknown as Href);
  }, [user]);

  useEffect(() => {
    if (!activityOutbox || !user?.user_id) return;
    const generation = viewerGeneration;
    const unsubscribe = activityOutbox.subscribe(({
      acknowledgedActivities = [],
      invalidatedFeed,
      feedVersion,
    }) => {
      if (!authSessionLifecycle.isCurrent(generation)) return;
      if (!invalidatedFeed) return;
      settleLikesGivenCountAdjustments(acknowledgedActivities.map((activity) => activity.event_id));
      const overrides = queryClient.getQueryData<ProfileLikeOverrides>(
        profileLikeOverridesQueryKey(user?.user_id),
      );
      queryClient.setQueriesData<InfiniteData<ProfileRepositoryPage, string | null>>(
        profileRepositoryInvalidationFilters(user?.user_id, 'likes'),
        cached => patchConfirmedProfileRepositories(cached, acknowledgedActivities, overrides),
      );
      queryClient.setQueryData<ProfileLikeOverrides>(
        profileLikeOverridesQueryKey(user?.user_id),
        current => settleProfileLikeOverrides(current, acknowledgedActivities),
      );
      void queryClient.invalidateQueries(profileRepositoryInvalidationFilters(user?.user_id, 'likes'));
      controller.markStale(feedVersion);
      void checkOnboardingStatus().catch(() => undefined);
    });
    const stopLifecycle = startActivityOutboxLifecycle({
      flush: flushActivityBatch,
      intervalMs: ACTIVITY_FLUSH_INTERVAL_MS,
      subscribeAppState: listener => {
        const subscription = AppState.addEventListener('change', listener);
        return () => subscription.remove();
      },
      subscribeConnectivity: listener => NetInfo.addEventListener(listener),
    });

    return () => {
      stopLifecycle();
      unsubscribe();
    };
  }, [
    activityOutbox,
    checkOnboardingStatus,
    flushActivityBatch,
    controller,
    queryClient,
    settleLikesGivenCountAdjustments,
    user?.user_id,
    viewerGeneration,
  ]);

  const visiblePages = useRef(data?.pages);
  useLayoutEffect(() => { visiblePages.current = data?.pages; }, [data?.pages]);
  const [viewableItems, setViewableItems] = useState<string[]>([]);
  const onViewableItemsChanged = useCallback(({ viewableItems }: any) => {
    visibleIds.current = viewableItems.filter((v: any) => v.isViewable !== false).map((v: any) => v.item.feedId);
    if (pendingSkip.current && !visibleIds.current.includes(pendingSkip.current)) pendingSkip.current = null;
    const id = visibleIds.current.at(-1);
    if (id && id !== progress.current.id) {
      const at = Date.now();
      const previous = progress.current;
      progress.current = { id, at, fast: previous.at > 0 && at - previous.at < 800, revision: previous.revision + 1 };
    }
    setViewableItems(visibleIds.current);
    if (!activeRef.current) return;
    for (const page of visiblePages.current ?? []) {
      if (viewableItems.some((visible: any) => visible.isViewable !== false
        && page.items.some(item => item.repo_id === visible.item.repository.id))) {
        markFeedFirstVisible(page.timing);
      }
    }
  }, []);

  const activeIndex = feedItems.findIndex(item => item.feedId === viewableItems.at(-1));
  const moveTo = (index: number) => {
    if (!active || !feedItems[index] || !authSessionLifecycle.isCurrent(viewerGeneration)) return;
    listRef.current?.scrollToOffset({ offset: index * pageHeight, animated: !reduceMotion });
  };

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = Math.max(event.nativeEvent.layout.height, 1);
    const nextWidth = Math.max(
      Math.min(event.nativeEvent.layout.width, responsiveWidth, 520),
      1
    );
    setViewport((current) =>
      current.width === nextWidth && current.height === nextHeight
        ? current
        : { width: nextWidth, height: nextHeight }
    );
  }, [responsiveWidth, setViewport]);

  useLayoutEffect(() => {
    return () => {
      refreshRequest.current?.abort();
      refreshRequest.current = null;
    };
  }, [feedQueryKey, viewerGeneration, controller]);

  const showPage = (page: FeedPage) => {
    if (!authSessionLifecycle.isCurrent(viewerGeneration) || committedViewerKey.current !== feedQueryKey) return;
    pendingSkip.current = null;
    lastPrefetch.current = null;
    visibleIds.current = [];
    setViewableItems([]);
    retentionPins.current = [];
    scrollOffset.current = 0;
    committedItems.current = [];
    queryClient.setQueryData<InfiniteData<FeedPage>>(feedQueryKey, { pages: [page], pageParams: [null] });
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
    setRefreshState(undefined);
  };

  const refreshFeed = async () => {
    if (refreshRequest.current || !active || !authSessionLifecycle.isCurrent(viewerGeneration)) return;
    if (refresh?.ready) return showPage(refresh.ready);
    const scope = { key: feedQueryKey, generation: viewerGeneration, controller };
    if (offline) {
      setRefreshState({ ...scope, message: 'Offline · Try again later' });
      return;
    }
    const request = new AbortController();
    const revision = progress.current.revision;
    const assertCurrent = () => {
      throwIfAborted(request.signal);
      authSessionLifecycle.assertCurrent(viewerGeneration);
    };
    refreshRequest.current = request;
    setRefreshState({ ...scope, refreshing: true });
    try {
      await queryClient.cancelQueries({queryKey:feedQueryKey,exact:true});
      assertCurrent();
      const token = await SecureStore.getItemAsync('access_token');
      assertCurrent();
      if (!token) throw new Error('Your session has expired.');
      lastPrefetch.current = progress.current.id;
      const preserveSession = await feedSessions(token).reset(controller.getSessionId());
      assertCurrent();
      controller.reset({preserveSession});
      // A refresh is a single replacement, never a refetch of all old pages.
      const page = await controller.load(null, request.signal);
      assertCurrent();
      if (!page.items.length) {
        controller.markStale();
        setRefreshState({ ...scope, message: 'No new projects yet' });
      } else if (!activeRef.current || revision !== progress.current.revision) {
        setRefreshState({ ...scope, ready: page });
      } else {
        showPage(page);
      }
    } catch {
      if (!request.signal.aborted && authSessionLifecycle.isCurrent(viewerGeneration)) {
        controller.markStale();
        setRefreshState({ ...scope, message: 'Could not refresh · Try again' });
      }
    } finally {
      if (refreshRequest.current === request) refreshRequest.current = null;
    }
  };
  const loadMore = useCallback(() => {
    if (!refreshRequest.current && !awaitingPage && active && !offline && hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [active, awaitingPage, offline, fetchNextPage, hasNextPage, isFetching]);
  useEffect(() => {
    const lastVisible = feedItems.findLastIndex(item => viewableItems.includes(item.feedId));
    if (lastVisible < 0 || awaitingPage) return;
    const id = feedItems[lastVisible].feedId;
    // A short response must not start another page while the reader stands still.
    if (lastPrefetch.current === id) return;
    const remaining = feedItems.length - lastVisible - 1;
    if (lastVisible === 0 && remaining > 0) return;
    if (shouldPrefetchFeedPage({
      remaining, hasNextPage: Boolean(hasNextPage), fetching: isFetching, failed: isFetchNextPageError,
      active, online: !offline, expensive, fast: progress.current.fast,
    })) {
      lastPrefetch.current = id;
      loadMore();
    }
  }, [active, awaitingPage, expensive, offline, feedItems, hasNextPage, isFetching, isFetchNextPageError, loadMore, viewableItems]);
  const boundary = (
    <View style={styles.boundary} accessibilityLiveRegion="polite">
      {refresh?.ready ? <Pressable accessibilityRole="button" onPress={refreshFeed} style={styles.boundaryButton}>
          <Text style={styles.retryText}>Show new projects</Text>
        </Pressable>
        : offline ? <Text style={styles.messageBody}>Offline · Reconnect to load more</Text>
        : isFetchNextPageError || (hasNextPage && !isFetching && !awaitingPage) ? <Pressable accessibilityRole="button" onPress={loadMore} style={styles.boundaryButton}>
          <Text style={styles.retryText}>{isFetchNextPageError ? 'Couldn’t load more · Retry' : 'Load more projects'}</Text>
        </Pressable>
          : hasNextPage ? <ActivityIndicator color={REFERENCE_THEME.accent} accessibilityLabel="Loading more repositories" />
            : <Text style={styles.messageBody}>You&apos;ve reached the end · Refresh for more</Text>}
    </View>
  );

  if (offline && feedItems.length === 0) {
    return <View style={[styles.outer, styles.centered, styles.message]} onLayout={handleLayout}>
      <Text accessibilityRole="alert" style={styles.messageTitle}>You’re offline</Text>
      <Text style={styles.messageBody}>Home will load when you reconnect.</Text>
    </View>;
  }

  if ((isLoading || !active) && feedItems.length === 0) {
    return (
      <View style={[styles.outer, styles.centered]} onLayout={handleLayout}>
        <ActivityIndicator size="large" color={REFERENCE_THEME.accent} />
      </View>
    );
  }

  if (isError && feedItems.length === 0) {
    return (
      <View style={[styles.outer, styles.centered, styles.message]} onLayout={handleLayout}>
        <Text style={styles.messageTitle}>Couldn&apos;t load repositories</Text>
        <Text style={styles.messageBody}>
          {error instanceof Error ? error.message : 'The feed service is unavailable.'}
        </Text>
        <Pressable accessibilityRole="button" style={styles.retryButton} onPress={() => refetch()}>
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityHint="Browse repositories while recommendations are unavailable" style={styles.retryButton} onPress={() => router.push('/(tabs)/explore')}>
          <Text style={styles.retryText}>Explore repositories</Text>
        </Pressable>
      </View>
    );
  }

  if (!isLoading && feedItems.length === 0) {
    return (
      <View style={[styles.outer, styles.centered, styles.message]} onLayout={handleLayout}>
        <Text style={styles.messageTitle}>{data?.pages[0]?.mode === 'discovery' ? 'No repositories available yet' : 'Building your personalized feed'}</Text>
        <Text style={styles.messageBody}>
          {data?.pages[0]?.mode === 'discovery' ? 'The catalogue is empty. Please check again later.' : 'Your onboarding choices were saved. Retry while recommendations are prepared.'}
        </Text>
        <Pressable style={styles.retryButton} onPress={() => refetch()}>
          <Text style={styles.retryText}>Refresh Home</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.outer} onLayout={handleLayout}>
      <View nativeID="home-reader" style={[styles.feedShell, { width: pageWidth, height: pageHeight }]}>
        <FlatList
          ref={listRef}
          key={user?.user_id}
          data={feedItems}
          keyExtractor={(item) => item.feedId}
          renderItem={({ item, index }) => (
            <RepositoryFeedItem
              repository={item.repository}
              boundary={index === feedItems.length - 1 ? boundary : undefined}
              pageWidth={pageWidth}
              pageHeight={pageHeight}
              onQueueActivity={(event, flushNow) => handleQueueActivity(item.repository, event, flushNow)}
              onSavedChange={(saved, changed) => handleSavedChange(item.repository, saved, changed)}
              onOwnerPress={() => openOwnerProfile(item.repository)}
              onRepositoryPress={(navigationToken) => {
                rememberRepositoryPreview(queryClient, user?.user_id, item.repository);
                router.push(repositoryHref(item.repository.id,navigationToken));
              }}
              isViewable={active && viewableItems.includes(item.feedId)}
            />
          )}
          style={[styles.feedList, { height: pageHeight }, WEB_FEED_LIST_STYLE]}
          contentContainerStyle={styles.feedListContent}
          showsVerticalScrollIndicator={false}
          onRefresh={refreshFeed}
          refreshing={Boolean(refresh?.refreshing) || (isRefetching && !isFetchingNextPage)}
          snapToInterval={pageHeight}
          snapToAlignment="start"
          decelerationRate="fast"
          pagingEnabled
          disableIntervalMomentum
          overScrollMode="never"
          getItemLayout={(_, index) => ({
            length: pageHeight,
            offset: pageHeight * index,
            index,
          })}
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          windowSize={5}
          removeClippedSubviews={false}
          onScroll={event => {
            scrollOffset.current = Math.max(0, event.nativeEvent.contentOffset.y);
            retentionPins.current = feedViewportIds(committedItems.current, scrollOffset.current, pageHeight);
          }}
          scrollEventThrottle={16}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={VIEWABILITY_CONFIG}
        />
        <FeedHeader
          pageWidth={pageWidth}
          discovery={data?.pages[0]?.mode === 'discovery'}
          onRefresh={refreshFeed}
          refreshing={Boolean(refresh?.refreshing) || (isFetching && !isFetchingNextPage)}
          statusMessage={refresh?.message ?? null}
          onShowNew={refresh?.ready ? refreshFeed : undefined}
          previous={active && activeIndex > 0 ? () => moveTo(activeIndex - 1) : undefined}
          next={active && activeIndex >= 0 && activeIndex + 1 < feedItems.length ? () => moveTo(activeIndex + 1) : undefined}
        />
        {active && undo && !viewableItems.includes(undo.feedId) && (
          <View style={styles.notice}>
            <Text accessibilityLiveRegion="polite" style={styles.noticeText} numberOfLines={2}>
              Hidden · {undo.repository.fullName}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Undo not interested"
              accessibilityHint={`Restore ${undo.repository.fullName} without leaving this project`}
              style={styles.undo} onPress={undoDismissal}>
              <Text style={styles.undoText}>Undo</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

function patchConfirmedProfileRepositories(
  cached: InfiniteData<ProfileRepositoryPage, string | null> | undefined,
  acknowledgedActivities: readonly { event_id: string; repo_id: string; action: string }[],
  overrides: ProfileLikeOverrides | undefined,
): InfiniteData<ProfileRepositoryPage, string | null> | undefined {
  if (!cached) return cached;
  let pages = cached.pages;
  for (const activity of acknowledgedActivities) {
    const override = overrides?.[activity.repo_id];
    if (!override || override.eventId !== activity.event_id) continue;
    const liked = activity.action === 'like';
    pages = pages.map((page, index) => ({
      ...page,
      items: page.items.filter(item => item.id !== activity.repo_id),
    }));
    if (liked && pages.length > 0) {
      pages = [{ ...pages[0], items: [override.repository, ...pages[0].items] }, ...pages.slice(1)];
    }
  }
  return pages === cached.pages ? cached : { ...cached, pages };
}

const styles = StyleSheet.create({
  outer: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: REFERENCE_THEME.canvas,
  },
  notice: { position: 'absolute', zIndex: 8, bottom: 16, left: 14, right: 68, paddingLeft: 16,
    flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, borderRadius: 18,
    backgroundColor: REFERENCE_THEME.surfaceElevated, borderColor: REFERENCE_THEME.border, borderWidth: 1 },
  noticeText: { flex: 1, color: REFERENCE_THEME.text, fontFamily: 'NataSans-Medium', fontSize: 14 },
  undo: { minHeight: 48, paddingHorizontal: 14, justifyContent: 'center' },
  undoText: { color: REFERENCE_THEME.accentLight, fontFamily: 'NataSans-Bold', fontSize: 15 },
  centered: {
    justifyContent: 'center',
  },
  message: {
    paddingHorizontal: 32,
  },
  messageTitle: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 20,
    textAlign: 'center',
  },
  messageBody: {
    marginTop: 8,
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Regular',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  retryButton: {
    minHeight: 48, justifyContent: 'center',
    marginTop: 20,
    borderRadius: 10,
    backgroundColor: REFERENCE_THEME.accent,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  retryText: {
    color: REFERENCE_THEME.background,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 14,
  },
  boundary: {
    height: 56, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12,
  },
  boundaryButton: {
    minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 10,
    backgroundColor: REFERENCE_THEME.accent,
  },
  feedShell: {
    backgroundColor: REFERENCE_THEME.background,
    overflow: 'hidden',
    position: 'relative',
  },
  feedList: {
    flex: 1,
    width: '100%',
  },
  feedListContent: {
    flexGrow: 0,
  },
});
