import { authSessionLifecycle } from '@/api/session-lifecycle';
import { useReducedMotion } from 'react-native-reanimated';
import { KeyboardSurface } from '@/components/keyboard/keyboard-layout';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import {
  useMutation,
  useIsMutating,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Check,
  CheckCircle2,
  FolderHeart,
  Pin,
  Plus,
  Search,
  Sparkles,
  X,
} from 'lucide-react-native';

import {
  createRepositoryList,
  listMembershipKey,
  repositoryListsQueryKey,
  syncRepositoryLists,
  type ListDto,
} from '@/api/lists';
import { prepareQueuedActivity, toInteractionEventV2 } from '@/api/activity';
import { profileContentInvalidationFilters, profileRepositoryInvalidationFilters } from '@/api/profile-section-queries';
import { repositoryDetailQueryKey } from '@/api/repositories';
import type { FeedPage } from '@/api/feed';
import type { RepositoryDetail } from '@/models/repository';
import { REFERENCE_THEME } from '@/constants/theme';
import { useModalScrollLock } from '@/hooks/use-modal-scroll-lock';
import { repositoryListsQueryOptions } from '@/hooks/use-repository-lists';
import { useAuth } from '@/store/AuthContext';
import { feedQueryKey, patchFeedSaved } from '@/utils/feed-repository';
import { listRepositoryQueryKey } from '@/services/accountQueryCache';
import { loadPinnedRepositories, setRepositoryPinned } from '@/services/pinnedRepositoryStorage';
import * as SecureStore from '@/utils/storage';

export type SavePopupMutationState = { save: boolean; create: boolean; error: string | null };

type SavePopupProps = {
  mutations?: {
    state: SavePopupMutationState;
    onChange: React.Dispatch<React.SetStateAction<SavePopupMutationState>>;
  };
  isVisible: boolean;
  onClose: () => void;
  onSaved?: (saved: boolean, saveStateChanged: boolean) => void;
  onListMembershipsChanged?: (listIds: string[], saved: boolean) => void;
  repoId?: string;
  repoName?: string;
  repository?: RepositoryDetail;
  saved?: boolean;
  serveId?: string | null;
  sessionId?: string | null;
  impressionEventId?: string | null;
  position?: number | null;
};

const SHEET_HORIZONTAL_MARGIN = 24;
const SHEET_MAX_WIDTH = 480;
const COLLECTION_GRID_GAP = 12;

const palette = {
  background: REFERENCE_THEME.surface,
  elevated: '#242426',
  elevatedStrong: REFERENCE_THEME.surfaceElevated,
  border: REFERENCE_THEME.border,
  text: REFERENCE_THEME.text,
  secondary: REFERENCE_THEME.textSecondary,
  tertiary: REFERENCE_THEME.textTertiary,
  accent: REFERENCE_THEME.accent,
  accentText: '#07130A',
  saveAccent: '#63E08A',
  saveAccentText: '#071009',
  overlay: 'rgba(0,0,0,0.70)',
  danger: REFERENCE_THEME.danger,
};

function ListLayoutPreview({ loading = false }: { loading?: boolean }) {
  return (
    <View style={styles.loadingList}>
      <View accessibilityLabel="List card layout" style={styles.skeletonGrid}>
        {[0, 1, 2, 3].map((item) => (
          <View key={item} style={[styles.skeleton, { backgroundColor: palette.elevated, borderColor: palette.border }]}>
            <View style={styles.skeletonTopRow}>
              <View style={[styles.skeletonIcon, { backgroundColor: palette.elevatedStrong }]} />
              <View style={[styles.skeletonCheck, { borderColor: palette.tertiary }]} />
            </View>
            <View style={[styles.skeletonLine, { backgroundColor: palette.elevatedStrong }]} />
            <View style={[styles.skeletonLineShort, { backgroundColor: palette.elevatedStrong }]} />
          </View>
        ))}
      </View>
      {loading ? (
        <View accessibilityLabel="Loading Lists" accessibilityLiveRegion="polite" style={styles.previewLoadingOverlay}>
          <ActivityIndicator color={palette.accent} size="small" />
        </View>
      ) : null}
    </View>
  );
}

export function SavePopup({
  isVisible,
  onClose,
  onSaved,
  onListMembershipsChanged,
  repoId,
  repoName,
  repository,
  saved = repository?.viewerSaved,
  serveId,
  sessionId,
  impressionEventId,
  position,
  mutations,
}: SavePopupProps) {
  const { height, width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { checkOnboardingStatus, user } = useAuth();
  const viewerUserId = user?.user_id;
  const renderGeneration = authSessionLifecycle.currentGeneration();
  const selectionScope = `${viewerUserId ?? 'anonymous'}:${repoId ?? 'missing'}`;
  const queryClient = useQueryClient();
  const [modalHeight] = useState(height);
  const [translateY] = useState(() => new Animated.Value(height));
  const [overlayOpacity] = useState(() => new Animated.Value(0));
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchInputRef = useRef<TextInput>(null);
  const createInputRef = useRef<TextInput>(null);
  const createButton = useRef<View>(null);
  const restoreCreateFocus = useRef(false);
  const submitting = useRef(false);
  const [search, setSearch] = useState('');
  const [localSelection, setLocalSelection] = useState(() => ({
    scope: selectionScope,
    overrides: new Map<string, boolean>(),
  }));
  const [removalScope, setRemovalScope] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [localMessage, setLocalMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [localMutations, setLocalMutations] = useState<SavePopupMutationState>({ save: false, create: false, error: null });
  const pending = mutations?.state ?? localMutations;
  const setPending = mutations?.onChange ?? setLocalMutations;
  // Mutations outlive a dismissed sheet. Keep their errors with the row's busy
  // flags so the next sheet instance observes the original failure too.
  const message = pending.error ? { type: 'error' as const, text: pending.error } : localMessage;
  const setMessage = useCallback((value: typeof localMessage) => {
    setLocalMessage(value);
    setPending(current => ({ ...current, error: value?.type === 'error' ? value.text : null }));
  }, [setPending]);
  const mountedRef = useRef(false);

  useModalScrollLock(isVisible);

  const listsQuery = useQuery({
    ...repositoryListsQueryOptions(repoId, viewerUserId),
    enabled: isVisible && Boolean(repoId && viewerUserId),
    refetchOnMount: true,
    retry: 1,
    retryDelay: 500,
  });

  const pinQueryKey = ['pinned-repositories', viewerUserId] as const;
  const pinsQuery = useQuery({
    queryKey: pinQueryKey,
    enabled: isVisible && Boolean(viewerUserId && repository && repository.id === repoId),
    queryFn: async () => {
      authSessionLifecycle.assertCurrent(renderGeneration);
      const pins = await loadPinnedRepositories(viewerUserId!);
      authSessionLifecycle.assertCurrent(renderGeneration);
      return pins;
    },
  });
  const pinMutation = useMutation({
    mutationKey: pinQueryKey,
    mutationFn: async ({ pinned, generation }: { pinned: boolean; generation: number }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!viewerUserId || !repository || repository.id !== repoId) throw new Error('Repository information is missing.');
      await queryClient.cancelQueries({ queryKey: pinQueryKey, exact: true });
      authSessionLifecycle.assertCurrent(generation);
      await setRepositoryPinned(viewerUserId, repository, pinned);
      const pins = await loadPinnedRepositories(viewerUserId);
      authSessionLifecycle.assertCurrent(generation);
      return pins;
    },
    onSuccess: (pins, { generation }) => {
      if (authSessionLifecycle.isCurrent(generation)) queryClient.setQueryData(pinQueryKey, pins);
    },
  });
  const pinBusy = useIsMutating({ mutationKey: pinQueryKey, exact: true }) > 0;
  const isPinned = pinsQuery.data?.some(pin => pin.repositoryId === repoId) ?? false;
  const pinDisabled = pinBusy || pinsQuery.data === undefined || pinsQuery.isError;

  const listsUnavailable = listsQuery.data === undefined;
  const [listOrder, setListOrder] = useState(() => ({ scope: selectionScope, visible: isVisible, source: listsQuery.data, keys: listsQuery.data?.map(listMembershipKey) ?? [] }));
  if (listOrder.scope !== selectionScope || listOrder.visible !== isVisible || listOrder.source !== listsQuery.data) {
    const incoming = isVisible ? listsQuery.data?.map(listMembershipKey) ?? [] : [];
    const available = new Set(incoming);
    const retained = listOrder.scope === selectionScope && listOrder.visible && isVisible ? listOrder.keys.filter(key => available.has(key)) : [];
    const known = new Set(retained);
    setListOrder({ scope: selectionScope, visible: isVisible, source: listsQuery.data, keys: [...retained, ...incoming.filter(key => !known.has(key))] });
  }
  const lists = useMemo(() => {
    const incoming = listsQuery.data ?? [];
    if (listOrder.scope !== selectionScope || !listOrder.keys.length) return incoming;
    const remaining = new Map(incoming.map(list => [listMembershipKey(list), list]));
    const ordered: ListDto[] = [];
    for (const key of listOrder.keys) {
      const list = remaining.get(key);
      if (list) { ordered.push(list); remaining.delete(key); }
    }
    return [...ordered, ...remaining.values()];
  }, [listOrder, listsQuery.data, selectionScope]);
  const serverSelectedIds = useMemo(
    () => new Set(lists.filter((list) => list.selected).map(listMembershipKey)),
    [lists],
  );
  const [selectionBaseline, setSelectionBaseline] = useState(() => ({ scope: selectionScope, data: listsQuery.data, updatedAt: listsQuery.dataUpdatedAt }));
  // A successful full refresh can retire deleted checkboxes. Local edits and
  // creation responses alone must not be mistaken for a new server baseline.
  if (listsQuery.isSuccess && !listsQuery.isFetching && (selectionBaseline.scope !== selectionScope
    || selectionBaseline.data !== listsQuery.data || selectionBaseline.updatedAt !== listsQuery.dataUpdatedAt)) {
    setSelectionBaseline({ scope: selectionScope, data: listsQuery.data, updatedAt: listsQuery.dataUpdatedAt });
    if (localSelection.scope === selectionScope && localSelection.overrides.size) {
      const available = new Set((listsQuery.data ?? []).map(listMembershipKey));
      const retained = new Map([...localSelection.overrides].filter(([id]) => available.has(id)));
      if (retained.size !== localSelection.overrides.size) setLocalSelection({ scope: selectionScope, overrides: retained });
    }
  }
  const selectedIds = useMemo(() => {
    const selected = new Set(serverSelectedIds);
    if (localSelection.scope === selectionScope) {
      // Explicit checkbox edits survive refresh; untouched remote memberships
      // follow the new complete baseline instead of a stale full-set snapshot.
      for (const [id, checked] of localSelection.overrides) {
        if (checked) selected.add(id);
        else selected.delete(id);
      }
    }
    return selected;
  }, [localSelection, selectionScope, serverSelectedIds]);
  const filteredLists = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return lists;
    return lists.filter((list) =>
      list.name.toLocaleLowerCase().includes(query)
    );
  }, [lists, search]);
  const sheetWidth = Math.min(Math.max(width - SHEET_HORIZONTAL_MARGIN, 0), SHEET_MAX_WIDTH);
  const sheetMaxHeight = Math.min(460, height * 0.82);

  const haptic = useCallback(async (kind: 'selection' | 'success' = 'selection') => {
    if (process.env.EXPO_OS === 'web') return;
    if (kind === 'success') {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } else {
      await Haptics.selectionAsync().catch(() => undefined);
    }
  }, []);

  const closeAnimated = useCallback(() => {
    Keyboard.dismiss();
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: modalHeight,
        duration: reducedMotion ? 0 : 210,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(overlayOpacity, {
        toValue: 0,
        duration: reducedMotion ? 0 : 170,
        useNativeDriver: true,
      }),
    ]).start(({ finished }) => {
      if (!finished || !mountedRef.current) return;
      setSearch('');
      setRemovalScope(null);
      setLocalMessage(null);
      setIsCreating(false);
      setNewListName('');
      setLocalSelection({ scope: selectionScope, overrides: new Map() });
      onClose();
    });
  }, [modalHeight, onClose, overlayOpacity, selectionScope, translateY, reducedMotion]);

  useEffect(() => {
    if (!isVisible) return;
    translateY.setValue(modalHeight);
    overlayOpacity.setValue(0);
    Animated.parallel([
      Animated.timing(translateY, {
        toValue: 0,
        duration: reducedMotion ? 0 : 290,
        easing: Easing.bezier(0.32, 0.72, 0, 1),
        useNativeDriver: true,
      }),
      Animated.timing(overlayOpacity, {
        toValue: 1,
        duration: reducedMotion ? 0 : 200,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isVisible, modalHeight, overlayOpacity, translateY, reducedMotion]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!isCreating) {
      if (restoreCreateFocus.current) {
        restoreCreateFocus.current = false;
        createButton.current?.focus();
      }
      return;
    }
    const focusTimer = setTimeout(() => createInputRef.current?.focus(), 180);
    return () => clearTimeout(focusTimer);
  }, [isCreating]);

  const createMutation = useMutation({
    onMutate: (generation: number) => {
      authSessionLifecycle.assertCurrent(generation);
      setMessage(null);
      setPending(current => ({ ...current, create: true }));
    },
    mutationFn: async (generation: number) => {
      authSessionLifecycle.assertCurrent(generation);
      if (listsUnavailable || listsQuery.isFetching || listsQuery.isError) throw new Error('Load your Lists before creating a new one.');
      const name = newListName.trim();
      if (!name) throw new Error('List name is required.');
      const token = await SecureStore.getItemAsync('access_token');
      authSessionLifecycle.assertCurrent(generation);
      if (!token) throw new Error('Sign in to create a List.');
      return createRepositoryList({ name }, token);
    },
    onSuccess: async (list, generation) => {
      if (!authSessionLifecycle.isCurrent(generation)) return;
      setLocalSelection(current => ({
        scope: selectionScope,
        overrides: new Map(current.scope === selectionScope ? current.overrides : []).set(listMembershipKey(list), true),
      }));
      setIsCreating(false);
      setSearch('');
      setNewListName('');
      setMessage({ type: 'success', text: `${list.name} created and selected.` });
      await haptic('success');
      if (!authSessionLifecycle.isCurrent(generation)) return;
      await queryClient.invalidateQueries({
        queryKey: ['repository-lists', viewerUserId],
      });
    },
    onError: (error, generation) => {
      if (authSessionLifecycle.isCurrent(generation)) setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Could not create List.' });
    },
    onSettled: (_result, _error, generation) => {
      submitting.current = false;
      if (authSessionLifecycle.isCurrent(generation)) setPending(current => ({ ...current, create: false }));
    },
  });

  const saveMutation = useMutation({
    mutationFn: async ({
      listIds,
      event,
      generation,
    }: {
      generation: number;
      listIds: string[];
      event: ReturnType<typeof toInteractionEventV2>;
    }) => {
      authSessionLifecycle.assertCurrent(generation);
      if (!repoId) throw new Error('Repository information is missing.');
      const token = await SecureStore.getItemAsync('access_token');
      authSessionLifecycle.assertCurrent(generation);
      if (!token) throw new Error('Sign in to save repositories.');
      return syncRepositoryLists(repoId, listIds, token, event);
    },
    onMutate: async ({ listIds, generation }) => {
      authSessionLifecycle.assertCurrent(generation);
      setMessage(null);
      setPending(current => ({ ...current, save: true }));
      const key = repositoryListsQueryKey(repoId, viewerUserId);
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      authSessionLifecycle.assertCurrent(generation);
      const previous = queryClient.getQueryData<ListDto[]>(key);
      const optimistic = queryClient.setQueryData<ListDto[]>(key, (current = []) => current.map((list) => ({
        ...list,
        selected: listIds.includes(listMembershipKey(list)),
      })));
      return { previous, optimistic, generation };
    },
    onError: (error, input, context) => {
      if (!authSessionLifecycle.isCurrent(input.generation)) return;
      if (context?.previous && queryClient.getQueryData(repositoryListsQueryKey(repoId, viewerUserId)) === context.optimistic) {
        queryClient.setQueryData(
          repositoryListsQueryKey(repoId, viewerUserId),
          context.previous,
        );
      }
      setMessage({ type: 'error', text: error instanceof Error ? error.message : 'Could not save repository.' });
    },
    onSuccess: async (result, input, context) => {
      if (!authSessionLifecycle.isCurrent(input.generation)) return;
      const previouslySelectedLists = context?.previous
        ?.filter((list) => list.selected)
        ?? [];
      const selectedLists = lists.filter((list) => result.selectedListIds.includes(listMembershipKey(list)));
      const previousIds = new Set(previouslySelectedLists.map(listMembershipKey));
      const selectedIds = new Set(result.selectedListIds);
      // If the server reports a save transition inconsistent with our old
      // snapshot, conservatively reconcile those known Lists as well.
      const staleMembership = !context?.previous
        || (result.saveStateChanged && Boolean(previouslySelectedLists.length) === result.saved);
      const changedLists = [...new Map(
        (staleMembership ? [...lists, ...(context?.previous ?? [])] : [...previouslySelectedLists, ...selectedLists])
          .filter(list => staleMembership || previousIds.has(listMembershipKey(list)) !== selectedIds.has(listMembershipKey(list)))
          .map((list) => [listMembershipKey(list), list]),
      ).values()];
      setMessage({
        type: 'success',
        text: result.selectedListIds.length > 0
          ? `Saved to ${result.selectedListIds.length} ${result.selectedListIds.length === 1 ? 'List' : 'Lists'}.`
          : 'Removed from Lists.',
      });
      if (repoId) {
        queryClient.setQueriesData<RepositoryDetail>(
          {queryKey:repositoryDetailQueryKey(repoId, viewerUserId)},
          (current) => current ? {
            ...current,
            selectedListIds: result.selectedListIds,
            viewerSaved: result.saved,
          } : current,
        );
        queryClient.setQueryData<InfiniteData<FeedPage, string | null>>(
          feedQueryKey(viewerUserId),
          (current) => patchFeedSaved(current, { repoId }, result.saved),
        );
      }
      // Saves from every surface can advance feed_version. Mark loaded pages
      // stale without refetching/remounting them; Home will offer a refresh.
      if (result.saveStateChanged) {
        await queryClient.invalidateQueries({
          queryKey: feedQueryKey(viewerUserId),
          exact: true,
          refetchType: 'none',
        });
      }
      if (!authSessionLifecycle.isCurrent(input.generation)) return;
      onSaved?.(result.saved, result.saveStateChanged);
      onListMembershipsChanged?.(result.selectedListIds, result.saved);
      await haptic('success');
      if (!authSessionLifecycle.isCurrent(input.generation)) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['repository-lists', viewerUserId],
        }),
        queryClient.invalidateQueries({
          queryKey: repositoryDetailQueryKey(repoId ?? '', viewerUserId),
          refetchType: 'none',
        }),
        queryClient.invalidateQueries({
          queryKey: ['savedRepos', viewerUserId],
          exact: true,
        }),
        queryClient.invalidateQueries(profileRepositoryInvalidationFilters(viewerUserId, 'saved')),
        queryClient.invalidateQueries(profileContentInvalidationFilters(viewerUserId)),
        ...changedLists.map((list) => queryClient.invalidateQueries({
          queryKey: listRepositoryQueryKey(
            list.source === 'collection' ? 'collection' : 'board',
            viewerUserId,
            list.id,
          ),
        })),
      ]);
      if (!authSessionLifecycle.isCurrent(input.generation)) return;
      void checkOnboardingStatus().catch(() => undefined);
      setLocalSelection({
        scope: selectionScope,
        overrides: new Map(),
      });
      if (mountedRef.current) closeTimer.current = setTimeout(closeAnimated, 900);
    },
    onSettled: (_result, _error, input) => {
      submitting.current = false;
      if (authSessionLifecycle.isCurrent(input.generation)) setPending(current => ({ ...current, save: false }));
    },
  });

  const isSaving = saveMutation.isPending || pending.save;
  const isCreatingList = createMutation.isPending || pending.create;
  const mutationBusy = isSaving || isCreatingList;
  const selectionBlocked = mutationBusy || listsUnavailable;
  const creationBlocked = selectionBlocked || listsQuery.isFetching || listsQuery.isError;

  const toggleList = (listId: string) => {
    if (selectionBlocked) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setMessage(null);
    setRemovalScope(null);
    const overrides = new Map(localSelection.scope === selectionScope ? localSelection.overrides : []);
    overrides.set(listId, !selectedIds.has(listId));
    setLocalSelection({ scope: selectionScope, overrides });
    void haptic();
  };

  const beginListCreation = () => {
    if (creationBlocked || submitting.current) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setMessage(null);
    restoreCreateFocus.current = true;
    setIsCreating(true);
    void haptic();
  };

  const cancelCreation = () => {
    if (mutationBusy || submitting.current) return;
    setIsCreating(false);
    setNewListName('');
  };
  const submitCreation = () => {
    if (!newListName.trim() || creationBlocked || submitting.current) return;
    submitting.current = true;
    createMutation.mutate(renderGeneration);
  };

  const removing = selectedIds.size === 0 && (serverSelectedIds.size > 0 || saved === true);
  const confirmingRemoval = removing && removalScope === selectionScope;
  const requestClose = () => {
    // A submitted mutation keeps running against its row if the sheet closes.
    if (isCreating && !mutationBusy && !submitting.current) cancelCreation();
    else if (confirmingRemoval) setRemovalScope(null);
    else closeAnimated();
  };
  const saveDisabled = mutationBusy
    || (selectedIds.size === 0 && !removing)
    || listsQuery.isLoading
    || listsQuery.isFetching
    || listsQuery.isError;

  if (!isVisible) return null;

  return (
    <Modal
      animationType="none"
      navigationBarTranslucent
      onRequestClose={requestClose}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible
    >
      <View style={styles.root}>
        <Pressable accessible={false} focusable={false} onPress={requestClose} style={StyleSheet.absoluteFill}>
          <Animated.View style={[styles.overlay, { backgroundColor: palette.overlay, opacity: overlayOpacity }]}>
            <BlurView intensity={22} tint="dark" style={StyleSheet.absoluteFill} />
          </Animated.View>
        </Pressable>

        <KeyboardSurface
          pointerEvents="box-none"
          style={[styles.keyboardLayer, { paddingTop: insets.top }]}
        >
          <Animated.View
            style={[
              styles.sheet,
              { flexShrink: 1, minHeight: 0 },
              {
                backgroundColor: palette.background,
                borderColor: palette.border,
                maxHeight: sheetMaxHeight,
                marginBottom: Math.max(insets.bottom, 12),
                transform: [{ translateY }],
                width: sheetWidth,
              },
            ]}
          >
            <View style={{ flexShrink: 1, minHeight: 0 }} accessibilityElementsHidden={isCreating}
              importantForAccessibility={isCreating ? 'no-hide-descendants' : 'auto'}
              {...(Platform.OS === 'web' ? { inert: isCreating } : {})}>
            <FlatList
              style={{ flexGrow: 0, flexShrink: 1, minHeight: 0 }}
              data={filteredLists}
              keyExtractor={listMembershipKey}
              numColumns={2}
              initialNumToRender={4}
              maxToRenderPerBatch={4}
              windowSize={3}
              extraData={selectedIds}
              columnWrapperStyle={styles.collectionRow}
              contentContainerStyle={{ paddingBottom: filteredLists.length ? 14 : 0 }}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              ListHeaderComponent={<>
                <View style={styles.header}>
                  <View style={styles.headerText}>
                    <Text style={[styles.title, { color: palette.text }]}>Save repository</Text>
                    <Text numberOfLines={1} style={[styles.subtitle, { color: palette.secondary }]}>
                      {repoName || 'Choose one or more Lists'}
                    </Text>
                  </View>
                  <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={14} onPress={closeAnimated} style={[styles.closeButton, { backgroundColor: palette.elevated }]}>
                    <X color={palette.secondary} size={18} />
                  </Pressable>
                </View>

                {lists.length > 0 && <View style={[styles.search, { backgroundColor: palette.elevated, borderColor: palette.border }]}>
                  <Search color={palette.tertiary} size={19} />
                  <TextInput
                    ref={searchInputRef}
                    accessibilityLabel="Search Lists"
                    onChangeText={setSearch}
                    placeholder="Search Lists"
                    placeholderTextColor={palette.secondary}
                    style={[styles.searchInput, { color: palette.text }]}
                    value={search}
                  />
                  {search ? (
                    <Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={14} onPress={() => { setSearch(''); searchInputRef.current?.focus(); }}>
                      <X color={palette.tertiary} size={17} />
                    </Pressable>
                  ) : null}
                </View>}

                {repository?.id === repoId && viewerUserId ? (
                  <View style={styles.pinSection}>
                    <Pressable
                      accessibilityLabel="Pin to profile"
                      accessibilityHint="Only on this device. This takes effect immediately and does not save to a List."
                      accessibilityRole="checkbox"
                      aria-checked={isPinned}
                      accessibilityState={{ checked: isPinned, disabled: pinDisabled, busy: pinBusy }}
                      disabled={pinDisabled}
                      onPress={() => { pinMutation.mutate({ pinned: !isPinned, generation: renderGeneration }); void haptic(); }}
                      style={[styles.pinRow, { backgroundColor: isPinned ? `${palette.accent}16` : palette.elevated, borderColor: isPinned ? palette.accent : palette.border }]}
                    >
                      <Pin color={isPinned ? palette.accent : palette.secondary} size={18} />
                      <View style={styles.pinCopy}>
                        <Text style={[styles.pinLabel, { color: palette.text }]}>Pin to profile</Text>
                        <Text style={[styles.pinHint, { color: palette.secondary }]}>On this device only · Updates instantly</Text>
                      </View>
                      {pinBusy || pinsQuery.isPending ? <ActivityIndicator color={palette.accent} size="small" /> : (
                        <View style={[styles.checkbox, { backgroundColor: isPinned ? palette.accent : 'transparent', borderColor: isPinned ? palette.accent : palette.tertiary }]}>
                          {isPinned ? <Check color={palette.accentText} size={13} strokeWidth={3} /> : null}
                        </View>
                      )}
                    </Pressable>
                    {pinMutation.isError ? <Text accessibilityLiveRegion="polite" style={[styles.pinError, { color: palette.danger }]}>Could not update pin. Try again.</Text> : null}
                    {pinsQuery.isError ? <Pressable accessibilityRole="button" accessibilityLabel="Retry loading pin" onPress={() => void pinsQuery.refetch()} style={styles.pinRetry}>
                      <Text style={{ color: palette.accent }}>Could not load pin. Retry</Text>
                    </Pressable> : null}
                  </View>
                ) : null}

                {listsQuery.isError ? (
                  <View style={{ alignItems: 'center', gap: 12, paddingVertical: 16 }}>
                    <Text accessibilityLiveRegion="polite" style={{ color: palette.danger, textAlign: 'center' }}>
                      Could not load all your Lists. Retry before saving.
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Retry loading Lists"
                      accessibilityState={{ disabled: listsQuery.isFetching }}
                      disabled={listsQuery.isFetching}
                      onPress={() => void listsQuery.refetch()}
                      style={{ minHeight: 48, paddingHorizontal: 20, justifyContent: 'center', borderRadius: 12, backgroundColor: palette.elevated }}
                    >
                      <Text style={{ color: palette.text }}>Retry</Text>
                    </Pressable>
                  </View>
                ) : null}
              </>}
              renderItem={({ item: list }) => {
                const membershipId = listMembershipKey(list);
                const selected = selectedIds.has(membershipId);
                const accent = list.color || palette.accent;
                return (
                  <View
                    style={[
                      styles.collectionCard,
                      {
                        backgroundColor: selected ? `${accent}16` : palette.elevated,
                        borderColor: selected ? accent : palette.border,
                      },
                    ]}
                  >
                    <View pointerEvents="none" style={styles.collectionCardContent}>
                      <View style={styles.collectionTopRow}>
                        <View style={[styles.collectionIcon, { backgroundColor: `${accent}20` }]}>
                          {list.icon ? (
                            <Text style={styles.emoji}>{list.icon}</Text>
                          ) : (
                            <FolderHeart color={accent} size={18} />
                          )}
                        </View>
                        <Animated.View style={[
                          styles.checkbox,
                          { backgroundColor: selected ? accent : 'transparent', borderColor: selected ? accent : palette.tertiary },
                        ]}>
                          {selected ? <Check color="#101510" size={13} strokeWidth={3} /> : null}
                        </Animated.View>
                      </View>
                      <View style={styles.collectionCopy}>
                        <Text numberOfLines={2} style={[styles.collectionName, { color: palette.text }]}>{list.name}</Text>
                        <Text numberOfLines={1} style={[styles.collectionMeta, { color: palette.secondary }]}>
                          {list.repositoryCount} {list.repositoryCount === 1 ? 'repository' : 'repositories'}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      accessibilityLabel={`${list.name}, ${list.repositoryCount} repositories`}
                      accessibilityRole="checkbox"
                      aria-checked={selected}
                      accessibilityState={{ checked: selected, disabled: selectionBlocked }}
                      disabled={selectionBlocked}
                      onPress={() => toggleList(membershipId)}
                      style={StyleSheet.absoluteFill}
                    />
                  </View>
                );
              }}
              ListEmptyComponent={
                <View style={styles.collectionList}>
                  {listsQuery.isLoading && lists.length === 0 ? (
                    <ListLayoutPreview loading />
                  ) : listsQuery.isError && lists.length === 0 ? null : (
                    <View style={styles.centerState}>
                      <Sparkles color={palette.accent} size={30} />
                      <Text style={[styles.stateTitle, { color: palette.text }]}>
                        {search ? 'No matching Lists' : 'Create your first List'}
                      </Text>
                      <Text style={[styles.stateBody, { color: palette.secondary }]}>
                        {search ? 'Try another search term.' : 'Organize repositories by project, topic, or inspiration.'}
                      </Text>
                    </View>
                  )}
                </View>
              }
            />

            <View style={[styles.footer, { borderTopColor: palette.border, backgroundColor: palette.background }]}>
              {message ? (
                <View accessibilityLiveRegion="polite" style={styles.messageRow}>
                  {message.type === 'success' ? <CheckCircle2 color={palette.accent} size={17} /> : <X color={palette.danger} size={17} />}
                  <Text selectable style={[styles.messageText, { color: message.type === 'success' ? palette.accent : palette.danger }]}>{message.text}</Text>
                </View>
              ) : null}

              {(!message || selectedIds.size > 0 && !isSaving) && !listsQuery.isLoading && !listsQuery.isError && (
                <Text accessibilityLiveRegion="polite" style={[styles.selectionCount, { color: palette.secondary }]}>
                  {confirmingRemoval ? 'Remove this repository from all your Lists?'
                    : removing ? 'No Lists selected. Removing will clear this save.'
                    : selectedIds.size ? `${selectedIds.size} ${selectedIds.size === 1 ? 'List' : 'Lists'} selected`
                    : 'Choose a List or create a new one to save.'}
                </Text>
              )}
              <View style={styles.footerActions}>
                <View
                  style={[
                    styles.newButtonFrame,
                    {
                      backgroundColor: palette.elevatedStrong,
                      borderColor: '#55555A',
                      opacity: creationBlocked ? 0.5 : 1,
                    },
                  ]}
                >
                  <View
                    pointerEvents="none"
                    style={{
                      flex: 1,
                      minHeight: 48,
                      paddingHorizontal: 10,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 7,
                    }}
                  >
                    {!confirmingRemoval && <Plus color={palette.accent} size={18} strokeWidth={2.4} />}
                    <Text numberOfLines={1} style={[styles.newButtonText, { color: palette.text }]}>
                      {confirmingRemoval ? 'Cancel' : 'New List'}
                    </Text>
                  </View>
                  <Pressable
                    ref={createButton}
                    accessibilityLabel={confirmingRemoval ? 'Cancel removal' : 'Create new List'}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: creationBlocked }}
                    disabled={creationBlocked}
                    onPress={confirmingRemoval ? () => setRemovalScope(null) : beginListCreation}
                    style={StyleSheet.absoluteFill}
                  />
                </View>

                <View
                  style={[
                    styles.saveButtonFrame,
                    !removing && !saveDisabled && styles.saveGlow,
                    { backgroundColor: removing ? '#FF918C' : palette.saveAccent },
                    saveDisabled && styles.disabled,
                  ]}
                >
                  <View
                    pointerEvents="none"
                    style={{
                      flex: 1,
                      minHeight: 48,
                      paddingHorizontal: 12,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {isSaving ? <ActivityIndicator color={palette.saveAccentText} /> : (
                      <Text style={[styles.saveText, { color: palette.saveAccentText }]}>
                        {confirmingRemoval ? 'Remove all' : removing ? 'Remove' : 'Save'}
                      </Text>
                    )}
                  </View>
                  <Pressable
                    accessibilityLabel={confirmingRemoval ? 'Confirm removal from all Lists'
                      : removing ? 'Remove repository from Lists' : 'Save repository to selected Lists'}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: saveDisabled }}
                    disabled={saveDisabled}
                    onPress={() => {
                      if (!repoId || saveDisabled || submitting.current) return;
                      if (removing && !confirmingRemoval) {
                        setMessage(null);
                        setRemovalScope(selectionScope);
                        return;
                      }
                      setRemovalScope(null);
                      const event = toInteractionEventV2(prepareQueuedActivity({
                        repo_id: repoId,
                        action: selectedIds.size > 0 ? 'save' : 'unsave',
                        serve_id: serveId ?? null,
                        ...(sessionId?{session_id:sessionId}:{}),
                        ...(impressionEventId?{impression_event_id:impressionEventId}:{}),
                        position: position ?? null,
                      }));
                      submitting.current = true;
                      saveMutation.mutate({ listIds: [...selectedIds], event, generation: renderGeneration });
                    }}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
              </View>
            </View>

            </View>
            {isCreating ? (
              <View accessibilityViewIsModal style={styles.creationOverlay}>
                <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />
                <Pressable
                  accessible={false}
                  focusable={false}
                  disabled={mutationBusy}
                  onPress={cancelCreation}
                  style={[StyleSheet.absoluteFill, styles.creationDim]}
                />
                <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{ maxHeight: "100%", width: "100%", maxWidth: 350 }} contentContainerStyle={[styles.createPanel, { backgroundColor: palette.elevatedStrong, borderColor: palette.border }]}>
                  <View style={styles.createHeader}>
                    <View style={styles.createHeading}>
                      <Text style={[styles.createTitle, { color: palette.text }]}>New List</Text>
                      <Text style={[styles.createSubtitle, { color: palette.secondary }]}>This List is private. Only you can see it.</Text>
                    </View>
                    <Pressable
                      accessibilityLabel="Cancel List creation"
                      accessibilityRole="button"
                      disabled={mutationBusy}
                      hitSlop={14}
                      onPress={cancelCreation}
                      style={[styles.createClose, { backgroundColor: palette.elevated }]}
                    >
                      <X color={palette.secondary} size={18} />
                    </Pressable>
                  </View>
                  <TextInput
                    accessibilityLabel="List name"
                    editable={!creationBlocked}
                    ref={createInputRef}
                    maxLength={100}
                    onChangeText={(value) => { setNewListName(value); if (message) setMessage(null); }}
                    onSubmitEditing={submitCreation}
                    placeholder="List name"
                    placeholderTextColor={palette.secondary}
                    returnKeyType="done"
                    style={[styles.createInput, { backgroundColor: palette.elevated, color: palette.text, borderColor: palette.border }]}
                    value={newListName}
                  />
                  {message?.type === 'error' ? (
                    <Text accessibilityLiveRegion="polite" selectable style={[styles.createError, { color: palette.danger }]}>{message.text}</Text>
                  ) : null}
                  <Pressable cssInterop={false}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: !newListName.trim() || creationBlocked }}
                    disabled={!newListName.trim() || creationBlocked}
                    onPress={submitCreation}
                    style={({ pressed }) => [
                      styles.createSubmit,
                      { backgroundColor: removing ? '#FF918C' : palette.saveAccent },
                      (!newListName.trim() || creationBlocked) && styles.disabled,
                      pressed && styles.pressed,
                    ]}
                  >
                    {isCreatingList ? <ActivityIndicator color={palette.saveAccentText} /> : (
                      <Text style={[styles.createSubmitText, { color: palette.saveAccentText }]}>Create</Text>
                    )}
                  </Pressable>
                </ScrollView>
              </View>
            ) : null}
          </Animated.View>
        </KeyboardSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
  keyboardLayer: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  sheet: { borderRadius: 26, borderWidth: 1, overflow: 'hidden', boxShadow: '0 22px 64px rgba(0,0,0,0.48)' },
  header: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 11, flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerText: { flex: 1, gap: 3 },
  title: { fontFamily: 'NataSans-Bold', fontSize: 19, lineHeight: 24 },
  subtitle: { fontFamily: 'NataSans-Regular', fontSize: 12, lineHeight: 16 },
  closeButton: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  search: { minHeight: 48, marginHorizontal: 14, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  searchInput: { flex: 1, minHeight: 46, fontFamily: 'NataSans-Regular', fontSize: 13 },
  pinSection: { marginHorizontal: 14, marginTop: 12, gap: 6 },
  pinRow: { minHeight: 48, borderRadius: 13, borderWidth: 1, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  pinCopy: { flex: 1, gap: 2, paddingVertical: 5 },
  pinHint: { fontFamily: 'NataSans-Regular', fontSize: 12, lineHeight: 17 },
  pinLabel: { fontFamily: 'NataSans-SemiBold', fontSize: 13.5 },
  pinError: { fontFamily: 'NataSans-Regular', fontSize: 12, lineHeight: 16 },
  pinRetry: { minHeight: 48, justifyContent: 'center' },
  collectionList: { padding: 14, gap: 9 },
  loadingList: { minHeight: 190, position: 'relative' },
  previewLoadingOverlay: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(29,29,31,0.34)' },
  skeletonGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: COLLECTION_GRID_GAP },
  skeleton: { flexBasis: '45%', maxWidth: '49%', minHeight: 108, flexGrow: 1, flexShrink: 0, borderWidth: 1, borderRadius: 15, padding: 10, gap: 8 },
  skeletonTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  skeletonIcon: { width: 32, height: 32, borderRadius: 10 },
  skeletonCheck: { width: 20, height: 20, borderWidth: 1.4, borderRadius: 7 },
  skeletonLine: { width: '72%', height: 9, borderRadius: 5 },
  skeletonLineShort: { width: '48%', height: 7, borderRadius: 4 },
  collectionRow: { paddingHorizontal: 14, marginTop: COLLECTION_GRID_GAP, columnGap: COLLECTION_GRID_GAP },
  collectionCard: { flexBasis: '45%', maxWidth: '49%', minHeight: 92, flexGrow: 1, flexShrink: 0, borderWidth: 1.2, borderRadius: 16, overflow: 'hidden', boxShadow: '0 4px 14px rgba(0,0,0,0.18)' },
  collectionCardContent: { flex: 1, padding: 10, gap: 7 },
  collectionTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  collectionIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 17 },
  collectionCopy: { gap: 1 },
  collectionName: { fontFamily: 'NataSans-SemiBold', fontSize: 13.5, lineHeight: 18 },
  collectionMeta: { fontFamily: 'NataSans-Regular', fontSize: 10.5, lineHeight: 14, fontVariant: ['tabular-nums'] },
  checkbox: { width: 20, height: 20, borderRadius: 7, borderWidth: 1.4, alignItems: 'center', justifyContent: 'center' },
  centerState: { minHeight: 174, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center', gap: 8 },
  stateTitle: { fontFamily: 'NataSans-Bold', fontSize: 16, textAlign: 'center' },
  stateBody: { fontFamily: 'NataSans-Regular', fontSize: 12.5, lineHeight: 18, textAlign: 'center' },
  footer: { flexShrink: 0, marginTop: 8, borderTopWidth: 1, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 14, gap: 9 },
  selectionCount: { fontFamily: 'NataSans-Medium', fontSize: 13, lineHeight: 18, textAlign: 'center', paddingBottom: 8 },
  footerActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  newButtonFrame: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1.2,
    borderRadius: 13,
    overflow: 'hidden',
  },
  saveButtonFrame: {
    flex: 1.12,
    minHeight: 48,
    borderRadius: 13,
    overflow: 'hidden',
  },
  saveGlow: { boxShadow: '0 4px 14px rgba(48,209,88,0.28)' },
  newButtonText: { flexShrink: 1, fontFamily: 'NataSans-SemiBold', fontSize: 12.5 },
  creationOverlay: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, zIndex: 20, alignItems: 'center', justifyContent: 'center', padding: 18 },
  creationDim: { backgroundColor: 'rgba(4,6,4,0.78)' },
  createPanel: { width: '100%', maxWidth: 350, borderWidth: 1, borderRadius: 18, padding: 15, gap: 11, boxShadow: '0 18px 50px rgba(0,0,0,0.55)' },
  createHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  createHeading: { flex: 1, gap: 2 },
  createTitle: { fontFamily: 'NataSans-Bold', fontSize: 15 },
  createSubtitle: { fontFamily: 'NataSans-Regular', fontSize: 13, lineHeight: 18 },
  createClose: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  createInput: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, fontFamily: 'NataSans-Regular', fontSize: 13 },
  createError: { fontFamily: 'NataSans-Medium', fontSize: 11.5, lineHeight: 16 },
  createSubmit: { minHeight: 48, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  createSubmitText: { fontFamily: 'NataSans-SemiBold', fontSize: 13.5 },
  messageRow: { minHeight: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  messageText: { flexShrink: 1, fontFamily: 'NataSans-Medium', fontSize: 12, textAlign: 'center' },
  saveText: { fontFamily: 'NataSans-Bold', fontSize: 13.5 },
  pressed: { opacity: 0.72, transform: [{ scale: 0.988 }] },
  disabled: { opacity: 0.5 },
});
