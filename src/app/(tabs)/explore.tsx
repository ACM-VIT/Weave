import { rememberRepositoryPreview } from '@/services/repositoryPreview';
import { TabScreen } from '@/components/navigation/TabScreen';
import { KeyboardSurface } from '@/components/keyboard/keyboard-layout';
import { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, ScrollView, StatusBar, Text, useWindowDimensions, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { router, useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { createUuid } from '@/utils/uuid';
import { useNetInfo } from '@react-native-community/netinfo';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { exploreBrowseQueryOptions, mergeExplorePages, prepareBrowseTab } from '@/api/explore';
import { fetchSearch } from '@/api/search';
import { MIN_SEARCH_LENGTH, searchQueryOptions, isSearchExpired, SearchSessions, SearchRequestTiming } from '@/api/search-query';
import SearchBar from '@/components/explore/SearchBar';
import RepoCard from '@/components/explore/RepoCard';
import TabBar from '@/components/explore/TabBar';
import TrendingRepoCard from '@/components/explore/TrendingRepoCard';
import SearchFilterTabs from '@/components/explore/search-filter-tabs';
import { searchResultHref, type SearchGroup, type SearchItem } from '@/models/search';
import { useAuth } from '@/store/AuthContext';
import type { TabName } from '@/types';

function SearchRow({ item, onOpen }: { item: SearchItem; onOpen: (item: SearchItem) => void }) {
  const open = () => onOpen(item);
  if (item.type === 'repository') return <TrendingRepoCard repo={item.data} onPress={open} />;
  const person = item.type === 'person';
  const title = person ? item.data.display_name || item.data.username : item.data.name;
  const subtitle = person ? `@${item.data.username}`
    : `${item.data.repositoryCount} ${item.data.repositoryCount === 1 ? 'repository' : 'repositories'}`;
  const description = person ? item.data.bio : item.data.description;
  return <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel={`Open ${person ? 'profile' : 'List'} ${title}`}
    accessibilityHint={subtitle} onPress={open}
    style={({ pressed }) => ({ padding: 16, gap: 5, borderRadius: 16, backgroundColor: '#1C1C1E', opacity: pressed ? 0.7 : 1 })}>
    <Text style={{ color: person ? '#9CC5FF' : '#EDC994', fontSize: 12, fontFamily: 'NataSans-SemiBold' }}>
      {person ? (item.data.user_id ? 'Developer' : 'GitHub profile') : 'List'}
    </Text>
    <Text numberOfLines={2} style={{ color: '#FFFFFF', fontSize: 17, lineHeight: 23, fontFamily: 'NataSans-SemiBold' }}>{title}</Text>
    <Text style={{ color: '#BCBCC5', fontSize: 13, lineHeight: 19, fontFamily: 'NataSans-Medium' }}>{subtitle}</Text>
    {description ? <Text numberOfLines={3} style={{ color: '#CDCDD5', fontSize: 13, lineHeight: 19, fontFamily: 'NataSans-Regular' }}>{description}</Text> : null}
  </Pressable>;
}

export default function ExploreTab() {
  return <TabScreen><ExploreScreen /></TabScreen>;
}

function ExploreScreen() {
  const insets = useSafeAreaInsets();
  const network = useNetInfo();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<TabName>('Latest');
  const [sessions] = useState(() => new SearchSessions(Platform.OS === 'web' ? createUuid : randomUUID));
  const [searchTiming] = useState(() => new SearchRequestTiming());
  const [searchInput, setSearchInput] = useState({ value: '', group: 'all' as SearchGroup });
  const { value: searchQuery, group } = searchInput;
  const searchId = sessions.get(user?.user_id, searchQuery, group);
  const setSearchQuery = (value: string) => {
    searchTiming.typed();
    setSearchInput(previous => ({ ...previous, value }));
  };
  const setGroup = (nextGroup: SearchGroup) => {
    searchTiming.explicit();
    setSearchInput(previous => previous.group === nextGroup ? previous : { ...previous, group: nextGroup });
  };
  const restartSearch = () => {
    searchTiming.explicit();
    sessions.get(user?.user_id, searchQuery, group, true);
    setSearchInput(previous => ({ ...previous }));
  };
  const [period, setPeriod] = useState<string>();
  const [composing, setComposing] = useState(false);
  const query = searchQuery.trim();
  const searching = query.length > 0;
  const search = useInfiniteQuery(searchQueryOptions({
    viewer: user?.user_id, query, group, searchId, composing, offline, timing: searchTiming,
    send: (cursor, signal) => fetchSearch(user?.user_id, query, group, searchId, cursor, signal),
  }));
  const browse = useInfiniteQuery({
    ...exploreBrowseQueryOptions(user?.user_id, activeTab, period),
    enabled: !searching && !offline && Boolean(user?.user_id),
  });
  const items = useMemo<SearchItem[]>(() => searching
    ? [...new Map((search.data?.pages ?? []).flatMap(page => page.items).map(item => [`${item.type}:${item.id}`,item])).values()]
    : mergeExplorePages(browse.data?.pages ?? []).map(repo => ({ type: 'repository', id: repo.id, data: repo })),
  [searching,search.data?.pages,browse.data?.pages]);
  const current = searching ? search : browse;
  const retryRefresh = () => {
    searchTiming.explicit();
    if (searching && isSearchExpired(search.error)) restartSearch();
    else void current.refetch();
  };
  const { width, fontScale } = useWindowDimensions();
  const grid = searching || activeTab === 'Latest';
  const availableWidth = Math.min(width, 1024) / Math.max(1, fontScale);
  const columns = searching ? (availableWidth >= 680 ? 2 : 1)
    : availableWidth >= 800 ? 3 : availableWidth >= 360 ? 2 : 1;
  const ResultsList = grid ? FlashList<SearchItem> : FlatList<SearchItem>;
  const periods = browse.data?.pages[0]?.availablePeriods ?? [];
  const selectedPeriod = activeTab === 'Trending' ? browse.data?.pages[0]?.period ?? period : undefined;
  const listKey = JSON.stringify([user?.user_id, grid ? columns : 1, searching ? [group, query, searchId] : [activeTab, selectedPeriod]]);
  const listRef = useRef<{
    scrollToOffset: (options: {offset:number;animated:boolean}) => void;
    getScrollableNode?: () => unknown;
  } | null>(null);
  const scrollPosition = useRef({key:listKey,offset:0});
  const returnPosition = useRef<{key:string;offset:number} | null>(null);
  const focused = useRef(false);
  const paginationFlights = useRef(new Set<string>());
  // FlashList can reach the end on mount, when restoring a route or after an
  // append. Only a user scroll on this page may spend another request.
  const scrollIntent = useRef<string | null>(null);
  const pageKey = JSON.stringify([listKey, current.data?.pages.length]);
  const beginScroll = () => {
    returnPosition.current = null;
    scrollIntent.current = focused.current && !current.isFetching && !network.details?.isConnectionExpensive
      ? pageKey : null;
  };
  const loadNextPage = (explicit = false) => {
    scrollIntent.current = null;
    if (!focused.current || offline || composing || !user?.user_id || current.isFetching
      || (searching && query.length < MIN_SEARCH_LENGTH) || paginationFlights.current.has(listKey)) return;
    const retry = explicit && current.isFetchNextPageError;
    if (!retry && (!current.hasNextPage || current.isError || current.isFetchNextPageError)) return;
    if (retry && searching && isSearchExpired(search.error)) return restartSearch();
    paginationFlights.current.add(listKey);
    searchTiming.explicit();
    void current.fetchNextPage({ cancelRefetch: false }).catch(() => undefined)
      .finally(() => paginationFlights.current.delete(listKey));
  };
  const restorePosition = useCallback(() => {
    const saved = returnPosition.current;
    if (!focused.current || !saved) return;
    if (saved.key !== listKey) { returnPosition.current = null; return; }
    if (!listRef.current) return;
    if (Platform.OS === 'web' && saved.offset > 0) {
      const node = listRef.current.getScrollableNode?.() as {clientHeight:number;scrollHeight:number} | undefined;
      // A focused screen may still have collapsed content. Scrolling now would
      // clamp to zero; keep the snapshot until visible content is laid out.
      if (node && (!node.clientHeight || node.scrollHeight - node.clientHeight + 1 < saved.offset)) return;
    }
    listRef.current.scrollToOffset({offset:saved.offset,animated:false});
    scrollPosition.current = saved;
    returnPosition.current = null;
  }, [listKey]);
  useFocusEffect(useCallback(() => {
    focused.current = true;
    // A retained web list can already be visible. A delayed restore would
    // overwrite the first scroll after Back. Collapsed lists still wait for layout.
    if (Platform.OS === 'web') restorePosition();
    const frame = requestAnimationFrame(restorePosition);
    return () => { focused.current = false; scrollIntent.current = null; cancelAnimationFrame(frame); };
  }, [restorePosition]));
  const openResult = (item: SearchItem) => {
    // A web tap may arrive before the final throttled scroll event. Read the
    // visible position before the navigator covers the list.
    const node = Platform.OS === 'web'
      ? listRef.current?.getScrollableNode?.() as { scrollTop?: number } | undefined
      : undefined;
    const offset = scrollPosition.current.key === listKey ? scrollPosition.current.offset : 0;
    returnPosition.current = { key: listKey, offset: Math.max(0, node?.scrollTop ?? offset) };
    if (item.type === 'repository') rememberRepositoryPreview(queryClient, user?.user_id, item.data);
    router.push(searchResultHref(item));
  };
  const fallback = searching && search.data?.pages.some(page => page.mode === 'lexical');
  const status = searching && query.length < MIN_SEARCH_LENGTH ? 'Type at least 2 characters to search.'
    : composing ? 'Finish typing to search.'
    : offline || current.fetchStatus === 'paused' ? 'You’re offline. Reconnect to search again.'
    : current.isError ? 'Could not load results. Check your connection and try again.'
    : searching && group === 'people' ? 'No people found. Try a name or username.'
    : searching && group === 'lists' ? 'No Lists found. Try a different name.'
    : searching ? 'No results found. Try another search or filter.'
    : activeTab === 'Trending' ? 'No trending projects for this period yet. Browse Latest for new projects.'
    : 'No new projects yet. Check back later.';
  return <KeyboardSurface style={{ flex: 1, minHeight: 0, width: '100%', maxWidth: 1024, alignSelf: 'center', backgroundColor: '#000000' }}>
    <StatusBar barStyle="light-content" />
    <View style={{ paddingTop: Math.max(28,insets.top+16), paddingBottom: 8 }}>
      <Text accessibilityRole="header" style={{ color: '#FFFFFF', paddingHorizontal: 20, fontSize: 30, fontFamily: 'NataSans-Bold' }}>Explore</Text>
      <SearchBar value={searchQuery} onChangeText={setSearchQuery} onCompositionChange={setComposing} />
      {searching ? <SearchFilterTabs value={group} onChange={setGroup} /> : null}
      {!searching ? <TabBar activeTab={activeTab} onTabChange={setActiveTab}
        onTabIntent={(tab) => {
          if (user?.user_id && !offline && !network.details?.isConnectionExpensive) {
            void prepareBrowseTab(queryClient, user.user_id, tab, period);
          }
        }} /> : null}
      {!searching && activeTab === 'Trending' && periods.length > 1 ? <ScrollView horizontal accessibilityRole="tablist" contentContainerStyle={{ paddingHorizontal: 20, gap: 8, paddingTop: 12 }}>
        {periods.map(value => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: value === selectedPeriod }} aria-selected={value === selectedPeriod} onPress={() => setPeriod(value)}
          style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: 'center', borderRadius: 22, backgroundColor: value === selectedPeriod ? '#FFFFFF' : '#272729' }}>
          <Text style={{ color: value === selectedPeriod ? '#000000' : '#FFFFFF', textTransform: 'capitalize' }}>{value}</Text>
        </Pressable>)}
      </ScrollView> : null}
    </View>
    <ResultsList
      key={listKey}
      ref={instance => { listRef.current = instance; }}
      onScroll={event => {
        if (focused.current) scrollPosition.current = {key:listKey,offset:event.nativeEvent.contentOffset.y};
      }}
      scrollEventThrottle={16}
      onEndReached={() => {
        if (scrollIntent.current === pageKey && !network.details?.isConnectionExpensive) loadNextPage();
      }}
      onEndReachedThreshold={0.5}
      onLayout={event => { if (event.nativeEvent.layout.height > 0) restorePosition(); }}
      onContentSizeChange={restorePosition}
      onScrollBeginDrag={beginScroll}
      {...(Platform.OS === 'web' ? {
        onWheel: beginScroll,
        onKeyDown: () => { returnPosition.current = null; },
      } : {})}
      data={items}
      keyExtractor={item => `${item.type}:${item.id}`}
      {...(grid ? {
        numColumns: columns,
        masonry: columns > 1,
        onCommitLayoutEffect: restorePosition,
        optimizeItemArrangement: searching,
        getItemType: (item: SearchItem) => item.type,
        showsVerticalScrollIndicator: false,
      } : {
        numColumns: 1,
        initialNumToRender: 8,
        maxToRenderPerBatch: 8,
        windowSize: 7,
      })}
      renderItem={({ item }) => grid ? (
        <View style={{ minWidth: 0, paddingHorizontal: 5, paddingBottom: 10 }}>
          {item.type === 'repository'
            ? <RepoCard repo={item.data} onPress={() => openResult(item)} />
            : <SearchRow item={item} onOpen={openResult} />}
        </View>
      ) : <SearchRow item={item} onOpen={openResult} />}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: grid ? 15 : 20, paddingTop: 8, paddingBottom: 16, ...(!grid ? { gap: 10 } : {}) }}
      ListHeaderComponent={<>
        {offline && items.length > 0 ? <Text accessibilityLiveRegion="polite" style={{ color: '#FFD60A', paddingBottom: 10 }}>You’re offline. Showing previous results.</Text> : null}
        {fallback ? <Text accessibilityLiveRegion="polite" style={{ color: '#FFD60A', paddingBottom: 10 }}>Showing keyword matches. Some related results may be unavailable.</Text> : null}
        {current.isError && !current.isFetchNextPageError && items.length > 0 ? <View style={{ paddingBottom: 10 }}>
          <Text style={{ color: '#FF6878' }}>Could not refresh. Showing previous results.</Text>
          <Pressable accessibilityRole="button" disabled={offline || current.isFetching} onPress={retryRefresh}
            style={{ minHeight: 48, justifyContent: 'center' }}>
            <Text style={{ color: '#63E6A9' }}>{searching && isSearchExpired(search.error) ? 'Restart search' : 'Try again'}</Text>
          </Pressable>
        </View> : null}
        {!searching && activeTab === 'Trending' && selectedPeriod && periods.length <= 1 ? <Text style={{ color: '#B8B8C0', paddingBottom: 10 }}>Trending · {selectedPeriod}</Text> : null}
      </>}
      ListEmptyComponent={<View style={{ minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
        {current.isLoading ? <ActivityIndicator color="#63E6A9" accessibilityLabel="Loading results" /> : <Text selectable accessibilityLiveRegion="polite" style={{ color: '#B8B8C0', textAlign: 'center' }}>{status}</Text>}
        {current.isError ? <Pressable accessibilityRole="button" disabled={offline} onPress={retryRefresh} style={{ minHeight: 48, justifyContent: 'center' }}><Text style={{ color: '#63E6A9' }}>{searching && isSearchExpired(search.error) ? 'Restart search' : 'Try again'}</Text></Pressable> : null}
      </View>}
      ListFooterComponent={current.isFetchingNextPage ? (
        <ActivityIndicator style={{ minHeight: 48 }} color="#63E6A9" accessibilityLabel="Loading more results" />
      ) : current.isFetchNextPageError || (current.hasNextPage && !current.isError) ? (
        <View style={{ alignItems: 'center' }}>
          {current.isFetchNextPageError ? (
            <Text accessibilityLiveRegion="polite" style={{ color: '#FF6878' }}>Could not load more results.</Text>
          ) : null}
          <Pressable accessibilityRole="button" disabled={offline || current.isFetching || composing}
            onPress={() => loadNextPage(true)}
            style={{ minHeight: 48, minWidth: 160, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: offline ? '#ACACB5' : '#63E6A9', fontSize: 15, fontWeight: '600' }}>
              {!current.isFetchNextPageError ? 'Load more' : searching && isSearchExpired(search.error) ? 'Restart search' : 'Try again'}
            </Text>
          </Pressable>
        </View>
      ) : null}
    />
  </KeyboardSurface>;
}
