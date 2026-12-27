import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import ts from 'typescript';
import React from 'react';
import { create } from 'react-test-renderer';
import { fixtureToken } from './support/startup-harness';
import type { fetchExploreRepos } from '../src/api/explore';
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { isSearchExpired, runSearchRequest, searchQueryOptions, SearchSessions, SearchRequestTiming, SEARCH_DEBOUNCE_MS } from "../src/api/search-query";
import { mapTrendingRepository } from "../src/api/explore-data";
import { mapRepositoryDetail } from "../src/utils/repository-mapper";
import { searchResultHref, SEARCH_GROUPS, type SearchPage } from "../src/models/search";
import { mapCollectionList, mapLegacyBoardList } from "../src/models/list";

describe("search", () => {
  const projection = {
    repo_id: 'canonical-id', name: 'vision', owner: 'owner', full_name: 'owner/vision',
    url: 'https://github.com/owner/vision', description: 'Useful image models.',
    primary_language: 'Python', star_count: 120, fork_count: 20,
  };

  const page = (cursor: string | null = null): SearchPage => ({
    items: [{ type: 'repository', id: projection.repo_id, data: mapRepositoryDetail(projection)! }],
    next_cursor: cursor, mode: 'hybrid',
  });

  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  test('returning to a search group offline reuses cached pages until explicitly restarted', () => {
    let sequence = 0;
    const sessions = new SearchSessions(() => `session-${++sequence}`);
    const client = new QueryClient();
    const input = { viewer: 'viewer', query: 'vision', group: 'all' as const,
      searchId: sessions.get('viewer', 'vision', 'all'), composing: false, offline: true, send: async () => page() };
    const options = searchQueryOptions(input);
    client.setQueryData(options.queryKey, { pages: [page()], pageParams: [null] });
    sessions.get('viewer', 'vision', 'people');
    const returned = searchQueryOptions({ ...input, searchId: sessions.get('viewer', ' vision ', 'all') });
    assert.deepEqual(client.getQueryData(returned.queryKey), { pages: [page()], pageParams: [null] });
    assert.notEqual(sessions.get('other-viewer', 'vision', 'all'), input.searchId);
    assert.notEqual(sessions.get('viewer', 'different', 'all'), input.searchId);
    const restarted = sessions.get('viewer', 'vision', 'all', true);
    assert.notEqual(restarted, input.searchId);
    assert.equal(sessions.get('viewer', 'vision', 'all'), restarted);
    client.clear();
  });

  test('Trending preserves backend ranking and rejects absent or malformed positions', () => {
    const repo = mapTrendingRepository({ ...projection, position: 1, score: 0.8, features: { trend_velocity: 12 } }, 'daily', null)!;
    assert.equal(repo.trend?.rank, 2);
    assert.equal(repo.trend?.score, 0.8);
    assert.equal(repo.trend?.features.trend_velocity, 12);
    assert.equal(repo.stats.stars, 120);
    assert.equal(repo.stats.forks, 20);
    assert.equal(repo.primaryLanguage, 'Python');
    assert.equal(mapTrendingRepository(projection, 'daily', null), null);
    assert.equal(mapTrendingRepository({ ...projection, position: 'bad' }, 'daily', null), null);
    assert.equal(mapTrendingRepository({ ...projection, position: null }, 'daily', null), null);
  });

  test('all result types route to existing internal entity routes', () => {
    assert.deepEqual(searchResultHref(page().items[0]), {
      pathname: '/repository/[repoId]', params: { repoId: 'canonical-id' },
    });
    for (const [user_id, profile_id] of [['user-id', null], [null, 'profile-id']]) {
      assert.deepEqual(searchResultHref({ type: 'person', id: 'person', data: {
        user_id, profile_id, username: 'dev', display_name: null, bio: null, github_handle: null, avatar_url: null,
      } }), { pathname: '/user/[username]', params: {
        username: 'dev', ...(user_id ? { userId: user_id } : { profileId: profile_id }),
      } });
    }
    for (const source of ['collection', 'legacy-board'] as const) {
      assert.deepEqual(searchResultHref({ type: 'list', id: 'list', data: {
        id: 'list', name: 'Vision', description: null, repositoryCount: 2, source, icon: null, color: null, nestedListCount: 0, selected: false, createdAt: null, updatedAt: null, lastUpdatedAt: null,
      } }), { pathname: '/board', params: {
        ...(source === 'collection' ? { collectionId: 'list', collectionType: 'collection' } : { boardId: 'list' }),
      } });
    }
    assert.deepEqual(SEARCH_GROUPS.map(group => group.id), ['all', 'repositories', 'people', 'lists']);
  });

  test('React Native signals allow search and cancel a superseded debounce before transport', async () => {
    const { AbortController: NativeAbortController } = await import('abort-controller');
    const controller = new NativeAbortController();
    const signal = controller.signal as AbortSignal;
    assert.deepEqual(await runSearchRequest(signal, 0, async () => page()), page());
    let called = false;
    const request = runSearchRequest(signal, 300, async () => { called = true; return page(); });
    controller.abort();
    await assert.rejects(request);
    assert.equal(called, false);
  });

  test('production query options preserve cached pages offline and separate viewers', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    const input = {
      viewer: 'viewer-a', query: 'vision', group: 'all' as const, searchId: 'session',
      composing: false, offline: false, send: async () => page('cursor-2'),
    };
    const options = searchQueryOptions(input);
    client.setQueryData(options.queryKey, { pages: [page('cursor-2')], pageParams: [null] });
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => {});
    observer.setOptions(searchQueryOptions({ ...input, offline: true }));
    assert.deepEqual(observer.getCurrentResult().data?.pages, [page('cursor-2')]);
    assert.deepEqual(searchQueryOptions({ ...input, offline: true }).queryKey, options.queryKey);
    assert.notDeepEqual(searchQueryOptions({ ...input, viewer: 'viewer-b' }).queryKey, options.queryKey);
    assert.equal(searchQueryOptions({ ...input, viewer: undefined }).enabled, false);
    assert.equal(searchQueryOptions({ ...input, query: 'v' }).enabled, false);
    assert.equal(searchQueryOptions({ ...input, composing: true }).enabled, false);
    unsubscribe(); client.clear();
  });

  test('superseding a production query aborts transport and ignores late results', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    let signal: AbortSignal | undefined;
    let release!: (value: SearchPage) => void;
    const input = {
      viewer: 'viewer', query: 'old', group: 'all' as const, searchId: 'old-session', composing: false, offline: false,
      send: async (_cursor: string | null, active: AbortSignal) => {
        signal = active;
        return new Promise<SearchPage>(resolve => { release = resolve; });
      },
    };
    // Seed a cursor so the first transport starts without the initial debounce.
    const observer = new InfiniteQueryObserver(client, {
      ...searchQueryOptions(input), initialPageParam: 'cursor',
    });
    const unsubscribe = observer.subscribe(() => {});
    await tick();
    observer.setOptions({
      ...searchQueryOptions({ ...input, query: 'new', searchId: 'new-session', send: async () => page() }),
      initialPageParam: 'cursor',
    });
    await tick();
    assert.equal(signal?.aborted, true);
    release({ items: [], next_cursor: null, mode: 'lexical' });
    await tick();
    assert.deepEqual(observer.getCurrentResult().data?.pages, [page()]);
    unsubscribe(); client.clear();
  });

  test('expired pagination retains results and a fresh session restarts from page one', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
    const cursors: (string | null)[] = [];
    const input = {
      viewer: 'viewer', query: 'vision', group: 'all' as const, searchId: 'expired', composing: false, offline: false,
      send: async (cursor: string | null) => {
        cursors.push(cursor);
        if (cursor) throw Object.assign(new Error('Search expired'), { status: 410 });
        return page('next');
      },
    };
    const options = searchQueryOptions(input);
    client.setQueryData(options.queryKey, { pages: [page('next')], pageParams: [null] });
    const observer = new InfiniteQueryObserver(client, options);
    const unsubscribe = observer.subscribe(() => {});
    await observer.fetchNextPage();
    assert.equal(isSearchExpired(observer.getCurrentResult().error), true);
    assert.equal(observer.getCurrentResult().isFetchNextPageError, true);
    assert.deepEqual(observer.getCurrentResult().data?.pages, [page('next')]);
    observer.setOptions(searchQueryOptions({ ...input, searchId: 'fresh' }));
    await new Promise(resolve => setTimeout(resolve, 330));
    assert.deepEqual(cursors, ['next', null]);
    assert.deepEqual(observer.getCurrentResult().data?.pageParams, [null]);
    assert.equal(observer.getCurrentResult().error, null);
    unsubscribe(); client.clear();
  });

  test('typing waits only for its remaining deadline while filter, restart and retry are immediate', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
    const timing = new SearchRequestTiming();
    const controller = new AbortController();
    let sends = 0;
    const send = async () => { sends += 1; return page(); };
    const input = { viewer: 'viewer', query: 'vision', group: 'all' as const,
      searchId: 'session', composing: false, offline: false, timing, send };
    const request = () => searchQueryOptions(input).queryFn!({
      signal: controller.signal, pageParam: null, queryKey: searchQueryOptions(input).queryKey,
      client: new QueryClient(), direction: 'forward', meta: undefined,
    });
    timing.typed();
    const typing = request();
    assert.equal(sends, 0);
    t.mock.timers.tick(299);
    await Promise.resolve();
    assert.equal(sends, 0);
    t.mock.timers.tick(1);
    await typing;
    assert.equal(sends, 1);
    for (const _intent of ['filter', 'restart', 'retry']) {
      timing.typed();
      timing.explicit();
      const explicit = request();
      assert.equal(sends, ['filter', 'restart', 'retry'].indexOf(_intent) + 2);
      await explicit;
    }
  });
});

describe("search repository model", () => {
  const repo = mapTrendingRepository({ repo_id:'canonical-id',full_name:'owner/vision',position:1,score:0.8,
    features:{ trend_velocity:12 },star_count:120,fork_count:20,primary_language:'Python',summary:'Useful image models.' },'daily','2026-10-19T00:00:00Z')!;

  test('Trending mapper preserves rank, features, score, language and canonical card fields', () => {
    assert.equal(repo.trend?.rank,2);assert.equal(repo.trend?.score,0.8);assert.equal(repo.trend?.features.trend_velocity,12);
    assert.equal(repo.stats.stars,120);assert.equal(repo.stats.forks,20);assert.equal(repo.primaryLanguage,'Python');
    assert.equal(repo.trend?.period,'daily');
    assert.equal(mapTrendingRepository({ repo_id:'x', full_name:'owner/repo', position:0 },'daily',null)?.trend?.rank,1);assert.equal(mapTrendingRepository({ repo_id:'x',full_name:'owner/repo',position:'bad' },'daily',null),null);
  });

  test('every search and Trending result routes internally to the correct Phase 2 entity', () => {
    const href = searchResultHref({type:'repository',id:repo.id,data:repo});
    assert.deepEqual(href,{pathname:'/repository/[repoId]',params:{repoId:'canonical-id'}});
    for (const [user_id,profile_id] of [['user-id',null],[null,'profile-id']]) {
      const person = searchResultHref({type:'person',id:'person',data:{user_id,profile_id,username:'medhansh',display_name:'Medhansh',bio:null,github_handle:null,avatar_url:null}});
      assert.equal(typeof person==='object' && person.pathname,'/user/[username]');
      assert.ok(typeof person==='object' && person.params && (user_id ? person.params.userId : person.params.profileId));
    }
    const collection = searchResultHref({type:'list',id:'list',data:mapCollectionList({collection_id:'c',name:'Vision'})});
    assert.deepEqual(collection,{pathname:'/board',params:{collectionId:'c',collectionType:'collection'}});
    const board = searchResultHref({type:'list',id:'list',data:mapLegacyBoardList({board_id:'b',name:'Vision'})});
    assert.deepEqual(board,{pathname:'/board',params:{boardId:'b'}});
    assert.deepEqual(SEARCH_GROUPS.map(v=>v.id),['all','repositories','people','lists']);
  });

  test('query cancellation aborts superseded debounce before transport starts', async () => {
    const controller = new AbortController(); let called=false;
    const pending = runSearchRequest(controller.signal,SEARCH_DEBOUNCE_MS,async()=>{called=true;return 'old';});
    controller.abort(); await assert.rejects(pending);assert.equal(called,false);
  });

  test('React Query key changes abort stale transport and cannot replace current results', async () => {
    const client = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
    let oldSignal: AbortSignal | undefined; let release: (value:string)=>void=()=>{};
    const observer = new InfiniteQueryObserver(client,{
      queryKey:['search','old'], initialPageParam:null, getNextPageParam:()=>undefined,
      queryFn:({signal})=>runSearchRequest(signal,0,async active=>{oldSignal=active;return new Promise<string>(resolve=>{release=resolve;});}),
    });
    const unsubscribe=observer.subscribe(()=>{});
    await new Promise(resolve=>setTimeout(resolve,10));
    observer.setOptions({queryKey:['search','new'],initialPageParam:null,getNextPageParam:()=>undefined,queryFn:({signal})=>runSearchRequest(signal,0,async()=> 'new')});
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(oldSignal?.aborted,true);release('old');
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.deepEqual(observer.getCurrentResult().data?.pages,['new']);
    unsubscribe();client.clear();
  });
});


function exploreTransport(send: (path: string, options: RequestInit, token: string) => Promise<unknown>) {
  const filename = resolve('src/api/explore.ts');
  const nativeRequire = createRequire(filename);
  const module = { exports: {} as { fetchExploreRepos: typeof fetchExploreRepos } };
  const javascript = ts.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
  new Function('require', 'module', 'exports', javascript)((name: string) => {
    if (name === './client') return { apiV2: send };
    if (name === '../utils/storage') return { getStorageItem: async () => fixtureToken('viewer') };
    return nativeRequire(name);
  }, module, module.exports);
  return module.exports.fetchExploreRepos;
}

test('Latest continues from the raw page when a malformed repository cannot render', async () => {
  const paths: string[] = [];
  const signal = new AbortController().signal;
  const fetchExplore = exploreTransport(async (path, options, token) => {
    paths.push(path);
    assert.equal(options.signal, signal);
    assert.equal(token, fixtureToken('viewer'));
    const offset = new URL(path, 'https://fixture.invalid').searchParams.get('offset');
    return { items: offset === '0'
      ? Array.from({ length: 24 }, (_, index) => index === 7 ? {} : {
        repo_id: `repo-${index}`, full_name: `fixture/repo-${index}`,
      })
      : [{ repo_id: 'repo-24', full_name: 'fixture/repo-24' }], limit: 24, offset: Number(offset) };
  });
  const first = await fetchExplore('viewer', 'Latest', '  private & query  ', 0, signal);
  assert.equal(first.items.length, 23);
  assert.deepEqual(first.items.slice(6, 9).map(repo => repo.id), ['repo-6', 'repo-8', 'repo-9']);
  assert.equal(first.nextOffset, 24, 'normalization cannot shorten the raw offset page');
  const second = await fetchExplore('viewer', 'Latest', '  private & query  ', first.nextOffset, signal);
  assert.deepEqual(second.items.map(repo => repo.id), ['repo-24']);
  assert.equal(second.nextOffset, undefined, 'a short raw page is exhausted');
  assert.deepEqual(paths, [
    '/repositories?limit=24&offset=0&q=private%20%26%20query',
    '/repositories?limit=24&offset=24&q=private%20%26%20query',
  ]);
});

test('Latest empty pages terminate and Trending keeps its ranked non-offset response', async () => {
  const paths: string[] = [];
  const fetchExplore = exploreTransport(async path => {
    paths.push(path);
    if (!path.startsWith('/repositories/trending')) return { items: [], limit: 24, offset: 24 };
    return { items: Array.from({ length: 24 }, (_, position) => ({
      repo_id: `trend-${position}`, full_name: `fixture/trend-${position}`, position,
    })), period: 'weekly', available_periods: ['daily', 'weekly'], captured_at: '2026-10-24T00:00:00Z' };
  });
  const empty = await fetchExplore('viewer', 'Latest', '', 24);
  assert.deepEqual(empty.items, []);
  assert.equal(empty.nextOffset, undefined);
  const trending = await fetchExplore('viewer', 'Trending', '', 0, undefined, 'weekly');
  assert.equal(trending.items.length, 24);
  assert.deepEqual(trending.items.slice(0, 3).map(repo => repo.trend?.rank), [1, 2, 3]);
  assert.equal(trending.nextOffset, undefined);
  assert.equal(trending.period, 'weekly');
  assert.deepEqual(trending.availablePeriods, ['daily', 'weekly']);
  assert.deepEqual(paths, ['/repositories?limit=24&offset=24', '/repositories/trending?period=weekly']);
});

test('canceling an Explore request preserves the transport AbortError', async () => {
  const controller = new AbortController();
  const abort = new DOMException('Explore request canceled', 'AbortError');
  const fetchExplore = exploreTransport(async (_path, options) => new Promise((_resolve, reject) => {
    assert.equal(options.signal, controller.signal);
    options.signal!.addEventListener('abort', () => reject(abort), { once: true });
  }));
  const request = fetchExplore('viewer', 'Latest', '', 24, controller.signal);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(request, error => error === abort);
});

test('Explore tab intent keeps stale histories and coalesces work for the selected missing tab',async () => {
  const {loadSource}=await import('./support/startup-harness');
  const requests: string[] = [];
  const {exploreBrowseQueryOptions, prepareBrowseTab}=loadSource('src/api/explore.ts',{
    '../utils/storage':{getStorageItem:async () => fixtureToken('alice')},
    './client':{apiV2:async (path:string) => { requests.push(path); return {items:[]}; }},
    '@/utils/repository-mapper':{mapRepositoryList:()=>[]},
  });
  const client=new QueryClient();
  const key=exploreBrowseQueryOptions('alice','Latest').queryKey;
  const cached={pages:[{items:['one'],nextOffset:20},{items:['two'],nextOffset:40},{items:['three'],nextOffset:60}],pageParams:[0,20,40]};
  client.setQueryData(key,cached,{updatedAt:1});
  try {
    await prepareBrowseTab(client,'bob','Trending');
    assert.deepEqual(requests, [], 'prefetch must not use a different account’s token');
    assert.equal(client.getQueryData(exploreBrowseQueryOptions('bob','Trending').queryKey), undefined);
    await prepareBrowseTab(client,'alice','Latest','weekly');
    assert.deepEqual(requests,[]);
    await Promise.all([prepareBrowseTab(client,'alice','Trending'),prepareBrowseTab(client,'alice','Trending')]);
    assert.deepEqual(requests,['/repositories/trending']);
    assert.deepEqual(client.getQueryData(key),cached,'Tab intent retains every loaded page and pagination offset');
  } finally {client.clear();}
});

// Reproduce the real screen losing its native list offset while hidden.
function exploreNavigation() {
  const filename = resolve('src/app/(tabs)/explore.tsx'), nativeRequire = createRequire(filename);
  let focused = true, viewer = 'viewer-a', physicalOffset = 0, sequence = 0, contentHeight = 6000;
  let expensive = false, offline = false, paginationReads = 0, refreshReads = 0;
  let currentSearchKey: unknown;
  const pagination: any = {hasNextPage:true,isFetching:false,isFetchingNextPage:false,isFetchNextPageError:false};
  let finishPage: (() => void) | undefined;
  const frames = new Map<number, FrameRequestCallback>();
  const originalFrame = globalThis.requestAnimationFrame, originalCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = callback => { frames.set(++sequence, callback); return sequence; };
  globalThis.cancelAnimationFrame = id => { frames.delete(id); };
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const List = React.forwardRef(function NavigationList(props: any, ref) {
    React.useImperativeHandle(ref, () => ({
      scrollToOffset: ({offset}: {offset:number}) => { physicalOffset = Math.min(offset,contentHeight-600); },
      getScrollableNode: () => ({scrollHeight:contentHeight,clientHeight:600,scrollTop:physicalOffset}),
    }));
    return React.createElement('ResultList', props, props.data.map((item: any) => React.createElement(React.Fragment,{key:item.id},props.renderItem({item}))),props.ListHeaderComponent,props.ListFooterComponent);
  });
  const repo = mapRepositoryDetail({repo_id:'repo',full_name:'owner/repo'})!;
  const module = {exports:{} as any};
  const javascript = ts.transpileModule(readFileSync(filename,'utf8'), {fileName:filename,
    compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
  new Function('require','module','exports',javascript)((name:string) => {
    if(name==='react-native')return {Platform:{OS:'web'},useWindowDimensions:()=>({width:820,fontScale:1}),FlatList:List,View:'View',Text:'Text',Pressable:'Pressable',ScrollView:'ScrollView',StatusBar:'StatusBar',ActivityIndicator:'ActivityIndicator'};
    if(name==='@shopify/flash-list')return {FlashList:List};
    if(name==='expo-router')return {router:{push(){}},useFocusEffect:(effect:()=>void|(()=>void))=>{
      const active=focused;
      React.useEffect(()=>active?effect():undefined,[active,effect]);
    }};
    if(name==='expo-crypto')return {randomUUID:()=>`search-${++sequence}`};
    if(name==='@react-native-community/netinfo')return {useNetInfo:()=>({isConnected:!offline,details:{isConnectionExpensive:expensive}})};
    if(name==='react-native-safe-area-context')return {useSafeAreaInsets:()=>({top:0,bottom:0})};
    if(name==='@/store/AuthContext')return {useAuth:()=>({user:{user_id:viewer}})};
    if(name==='@tanstack/react-query')return {useQueryClient:()=>({}),useInfiniteQuery:(options:any)=>{if(options.queryKey[0]==='explore-search')currentSearchKey=options.queryKey;return ({
      ...pagination,data:{pages:[{items:options.queryKey[0]==='explore-search'?[{type:'repository',id:repo.id,data:repo}]:[repo]}]},
      fetchNextPage:()=>{paginationReads++;return new Promise<void>(resolve=>{finishPage=resolve;});},
      refetch:()=>{refreshReads++;return Promise.resolve();},
    });}};
    if(name==='@/services/repositoryPreview')return {rememberRepositoryPreview(){}};
    if(name==='@/api/explore')return {exploreBrowseQueryOptions:()=>({queryKey:['browse']}),mergeExplorePages:(pages:any[])=>pages.flatMap(page=>page.items)};
    if(name==='@/api/search')return {fetchSearch(){throw Error('No search transport in navigation regression');}};
    if(name==='@/components/keyboard/keyboard-layout')return {KeyboardSurface:'KeyboardSurface'};
    if(name.startsWith('@/components/explore/'))return {__esModule:true,default:name.split('/').at(-1)};
    return nativeRequire(name);
  },module,module.exports);
  let root: ReturnType<typeof create>;
  const render=()=>React.act(()=>{if(root)root.update(React.createElement(module.exports.default));else root=create(React.createElement(module.exports.default));});
  return {
    async mount(){await render();},
    async end(){await React.act(()=>root.root.findByType('ResultList').props.onEndReached?.());},
    async pagination(state:Record<string,unknown>){Object.assign(pagination,state);await render();},
    async network(value:boolean, metered = false){offline=!value;expensive=metered;await render();},
    async type(value:string){await React.act(()=>root.root.findByType('SearchBar').props.onChangeText(value));},
    async finishPage(){await React.act(async()=>{finishPage?.();await Promise.resolve();});},
    get paginationReads(){return paginationReads;},
    get refreshReads(){return refreshReads;},
    get searchKey(){return currentSearchKey;},
    get listProps(){return root.root.findByType('ResultList').props;},
    async press(label:string){await React.act(()=>{const button=root.root.findAllByType('Pressable').find(node=>node.findAllByType('Text').some(text=>text.props.children===label));assert.ok(button,'retained results expose recovery');button.props.onPress();});},
    get bottomPadding(){return root.root.findByType('ResultList').props.contentContainerStyle.paddingBottom;},
    get footerLabels(){return root.root.findAllByType('Text').map(node=>node.props.children);},
    get footerSpinners(){return root.root.findAllByType('ActivityIndicator').length;},
    scrollBeforeEvent(offset:number){physicalOffset=offset;},
    async scroll(offset:number){physicalOffset=offset;await React.act(()=>root.root.findByType('ResultList').props.onScroll?.({nativeEvent:{contentOffset:{y:offset}}}));},
    async interrupt(){await React.act(()=>root.root.findByType('ResultList').props.onScrollBeginDrag?.());},
    async open(){await React.act(()=>root.root.findByType('RepoCard').props.onPress());},
    async focus(value:boolean){focused=value;if(!value)contentHeight=600;await render();},
    async layout(height=6000){contentHeight=height;await React.act(()=>{
      const props=root.root.findByType('ResultList').props;
      if(props.masonry)props.onCommitLayoutEffect?.();else props.onContentSizeChange?.(400,6000);
    });},
    async frame(){await React.act(()=>{for(const [id,callback] of [...frames]){frames.delete(id);callback(0);}});},
    async owner(value:string){viewer=value;await render();},
    get offset(){return physicalOffset;},
    async close(){await React.act(()=>root.unmount());globalThis.requestAnimationFrame=originalFrame;globalThis.cancelAnimationFrame=originalCancel;},
  };
}

test('mixed search cards pack into either column without holes and remain visible through paging',async()=>{
  const {loadSource}=await import('./support/startup-harness');
  const base='node_modules/@shopify/flash-list/dist/recyclerview/';
  const measurement=loadSource(base+'utils/measureLayout.js',{'react-native':{PixelRatio:{getPixelSizeForLayoutSize:(n:number)=>n,roundToNearestPixel:(n:number)=>n}}});
  const layoutBase=loadSource(base+'layout-managers/LayoutManager.js',{'../utils/measureLayout':measurement});
  const {RVMasonryLayoutManagerImpl}=loadSource(base+'layout-managers/MasonryLayoutManager.js',{'./LayoutManager':layoutBase});
  const SourceMasonry=loadSource('node_modules/@shopify/flash-list/src/recyclerview/layout-managers/MasonryLayoutManager.ts',{
    './LayoutManager':layoutBase,'../helpers/ConsecutiveNumbers':loadSource(base+'helpers/ConsecutiveNumbers.js',{}),
  }).RVMasonryLayoutManagerImpl;
  const {RVGridLayoutManagerImpl}=loadSource(base+'layout-managers/GridLayoutManager.js',{'./LayoutManager':layoutBase});
  const app=exploreNavigation();await app.mount();
  try{
    await app.type('re');
    const props=app.listProps;
    for(const Masonry of [RVMasonryLayoutManagerImpl,SourceMasonry]){
      const Manager=props.masonry?Masonry:RVGridLayoutManagerImpl;
      const manager=new Manager({windowSize:{width:400,height:500},horizontal:false,
        maxColumns:props.numColumns,optimizeItemArrangement:props.optimizeItemArrangement,
        overrideItemLayout(){},getItemType:()=> 'card'});
      const heights=[210,90,210,90,210,90,210,90,210,90,210,90];
      for(const [count,resized] of [[6,false],[heights.length,false],[heights.length,true]] as const){
        manager.modifyLayout([],count);
        manager.modifyLayout(heights.slice(0,count).map((height,index)=>({index,dimensions:{width:200,height:height+(resized && index===0?100:0)}})),count);
        manager.recomputeLayouts(0,count-1);
        const columnBottoms=[0,0];
        for(let index=0;index<count;index++){
          const layout=manager.getLayout(index),column=Math.round(layout.x/200);
          assert.equal(layout.y,Math.min(...columnBottoms),'each result must fill the shortest column, regardless of its type');
          assert.equal(layout.y,columnBottoms[column],'cards stack without unused row height');
          columnBottoms[column]=layout.y+layout.height;
        }
        assert.ok([0,2,4].some(index=>manager.getLayout(index).x!==0),'repository cards must not be assigned one dedicated column');
        for(let offset=0;offset<manager.getLayoutSize().height;offset+=100){
          const visible=manager.getVisibleLayouts(offset,offset+400);
          for(let index=0;index<count;index++){
            const layout=manager.getLayout(index);
            if(layout.y+layout.height>offset && layout.y<offset+400)assert.ok(visible.includes(index),`visible card ${index} was dropped at scroll offset ${offset}`);
          }
        }
      }
    }
  }finally{await app.close();}
});

test('Explore limits each scroll to one page and keeps explicit loading available on metered connections',async()=>{
  const app=exploreNavigation();await app.mount();
  try {
    assert.ok(app.bottomPadding<=24,'the navigator already reserves the tab bar');
    assert.ok(app.footerLabels.includes('Load more'));
    await app.end();
    assert.equal(app.paginationReads,0,'initial layout cannot consume another page');
    await app.interrupt();await app.end();await app.end();
    assert.equal(app.paginationReads,1,'repeated end events before a rerender must share one flight');
    await app.pagination({isFetching:true,isFetchingNextPage:true});
    assert.equal(app.footerSpinners,1);
    await app.end();assert.equal(app.paginationReads,1);
    await app.finishPage();await app.pagination({isFetching:false,isFetchingNextPage:false});
    await app.end();assert.equal(app.paginationReads,1,'an appended page cannot trigger another without user intent');
    await app.interrupt();await app.end();assert.equal(app.paginationReads,2);
    await app.finishPage();
    await app.network(true,true);await app.interrupt();await app.end();
    assert.equal(app.paginationReads,2,'metered connections wait for an explicit action');
    await app.press('Load more');await app.press('Load more');
    assert.equal(app.paginationReads,3,'rapid taps share a single page');
    await app.finishPage();
  } finally {await app.close();}
});

test('Explore automatic pagination stops on errors, offline, exhaustion and inactive screens',async()=>{
  const app=exploreNavigation();await app.mount();
  try {
    await app.pagination({isFetchNextPageError:true});await app.interrupt();await app.end();
    assert.equal(app.paginationReads,0);assert.ok(app.footerLabels.includes('Try again'));
    await app.pagination({isFetchNextPageError:false});await app.network(false);await app.interrupt();await app.end();
    await app.network(true);await app.pagination({hasNextPage:false});await app.interrupt();await app.end();
    await app.pagination({hasNextPage:true});await app.focus(false);await app.interrupt();await app.end();
    assert.equal(app.paginationReads,0);
    await app.focus(true);await app.type('x');await app.interrupt();await app.end();
    assert.equal(app.paginationReads,0,'short queries cannot issue pages');
    await app.type('repo');await app.interrupt();await app.end();
    assert.equal(app.paginationReads,1,'search results also auto-page');
    await app.finishPage();
  } finally {await app.close();}
});

test('Explore retained results recover from failed refreshes and expired searches',async()=>{
  const app=exploreNavigation();await app.mount();
  try {
    await app.pagination({isError:true,isFetchNextPageError:false});
    await app.press('Try again');assert.equal(app.refreshReads,1);
    await app.type('repo');
    await app.pagination({error:Object.assign(new Error('expired'),{status:410})});
    const previous=app.searchKey;
    await app.press('Restart search');
    assert.notDeepEqual(app.searchKey,previous,'expired searches restart with a new session');
    assert.equal(app.refreshReads,1,'an expired snapshot cannot be refetched');
  }finally{await app.close();}
});

test('Explore restores the scrolled list after repository Back without retaining hidden zero offsets', async () => {
  const app=exploreNavigation();await app.mount();
  try {
    // On web a tap can precede dispatch of the most recent scroll event.
    await app.frame();await app.scroll(200);app.scrollBeforeEvent(915);await app.open();
    await app.focus(false);await app.scroll(0);
    await app.focus(true);await app.frame();await app.frame();
    assert.equal(app.offset,0,'focus can precede the retained list content layout');
    await app.layout(1000);await app.frame();
    assert.equal(app.offset,0,'partially measured cells must not consume the return position');
    await app.layout();await app.frame();
    assert.equal(app.offset,915,'Back must restore the same loaded results position');
    await app.open();await app.focus(false);await app.scroll(0);await app.focus(true);await app.frame();
    await app.interrupt();await app.scroll(300);await app.layout();await app.frame();
    assert.equal(app.offset,300,'late layout cannot override a new user scroll');
  } finally {await app.close();}
});

test('Explore never restores a prior account navigation offset into the next account', async () => {
  const app=exploreNavigation();await app.mount();
  try {
    await app.frame();await app.scroll(915);await app.open();await app.focus(false);
    await app.scroll(0);await app.owner('viewer-b');await app.focus(true);await app.frame();await app.layout();await app.frame();
    assert.equal(app.offset,0);
  } finally {await app.close();}
});

test('Android interop retains Trending podium borders, background and row layout', async () => {
  const {nativeStyleRuntime} = await import('./support/native-style-runtime');
  const {loadSource} = await import('./support/startup-harness');
  const runtime=nativeStyleRuntime();
  const Card=loadSource('src/components/explore/TrendingRepoCard.tsx',{
    'react-native':runtime.native,'react/jsx-runtime':runtime.jsx,
  }).default;
  const repo=mapTrendingRepository({repo_id:'repo',name:'repo',owner:'owner',full_name:'owner/repo',
    url:'https://github.com/owner/repo',position:0,score:1,features:{}},'daily',null)!;
  let root!:ReturnType<typeof create>;
  await React.act(async () => {root=create(React.createElement(Card,{repo}));});
  try {
    const style=root.root.findByType('Pressable').props.style;
    const resolved=typeof style === 'function' ? style({pressed:false}) : style;
    assert.equal(resolved.borderWidth,1);
    assert.equal(resolved.borderColor,'#FFD60A');
    assert.equal(resolved.backgroundColor,'#1C1C1E');
    assert.equal(resolved.flexDirection,'row');
    assert.equal(resolved.padding,18);
  } finally {await React.act(async () => root.unmount());}
});


test('web search tabs announce the selected filter instead of only changing its colour', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { loadSource } = await import('./support/startup-harness');
  const nativeRequire = createRequire(resolve('src/components/explore/search-filter-tabs.tsx'));
  const Tabs = loadSource('src/components/explore/search-filter-tabs.tsx', {
    'react-native': nativeRequire('react-native-web'),
    '@/models/search': { SEARCH_GROUPS },
    './TabBar': loadSource('src/components/explore/TabBar.tsx', { 'react-native': nativeRequire('react-native-web') }),
  }).default;
  for (const selected of ['all', 'repositories', 'people', 'lists']) {
    const html = renderToStaticMarkup(React.createElement(Tabs, { value: selected, onChange() {} }));
    const tabs = [...html.matchAll(/<div[^>]*role="tab"[^>]*>/g)].map(match => match[0]);
    assert.equal(tabs.length, 4);
    assert.equal(tabs.filter(tab => tab.includes('aria-selected="true"')).length, 1);
    assert.ok(tabs[SEARCH_GROUPS.findIndex(group => group.id === selected)].includes('aria-selected="true"'));
    assert.equal(tabs.filter(tab => tab.includes('aria-selected="false"')).length, 3);
  }
});
