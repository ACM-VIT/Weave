import type { ReadmeDigest } from '@/models/readme-digest';
import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronRight,
  CircleAlert,
  Eye,
  GitFork,
  MessageCircle,
  Forward as ShareIcon,
  Star,
  CircleMinus,
  Ellipsis,
  Undo2,
  Bookmark,
  Heart,
} from 'lucide-react-native';

import { ActionSheet } from '../action-sheet';
import { RecommendationReason } from './RecommendationReason';
import { REFERENCE_THEME } from '@/constants/theme';
import { useAuth } from '@/store/AuthContext';
import { getAvatarColor } from '@/utils/avatar-color';
import {
  followStateQueryKey,
  getProfileFollowIdentity,
} from '@/utils/follow-state';
import type { RepositoryData } from '../../data/repositories';
import DescriptionCard, { SaveSwipeGestureContext } from './DescriptionCard';
import ReadmeCard from './ReadmeCard';
import type { FeedbackAction } from '../../api/activity';
import { FEEDBACK_ACTIONS } from '../../constants/feedbackActions';
import { FollowButton } from '../follow-button';

type QueueActivity = (
  event: { repo_id: string; action: FeedbackAction; dwell_seconds?: number },
  flushNow?: boolean
) => void;

type ActionButtonProps = {
  accessibilityLabel: string;
  active?: boolean;
  activeColor?: string;
  fillActive?: boolean;
  disabled?: boolean;
  count?: string;
  dense?: boolean;
  icon: React.ComponentType<{ color?: string; size?: number; strokeWidth?: number; fill?: string }>;
  iconSize?: number;
  label?: string;
  onPress: () => void;
  onPressIn?: () => void;
};

function formatCount(value?: number | string) {
  if (!value) return '0';
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return String(value);
  if (parsed >= 1_000_000) return `${(parsed / 1_000_000).toFixed(parsed >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  if (parsed >= 1_000) return `${(parsed / 1_000).toFixed(parsed >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  return String(parsed);
}

function getInitials(owner: string) {
  return owner
    .split(/[-_.\s]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('') || '?';
}

function patchOwnerFollowState(
  cachedFeed: unknown,
  ownerUserId: string | null,
  ownerProfileId: string | null,
  following: boolean,
): unknown {
  if (!cachedFeed || typeof cachedFeed !== 'object') return cachedFeed;
  const feed = cachedFeed as Record<string, unknown>;
  if (!Array.isArray(feed.pages)) return cachedFeed;

  let feedChanged = false;
  const pages = feed.pages.map((page) => {
    if (!page || typeof page !== 'object') return page;
    const pageRecord = page as Record<string, unknown>;
    if (!Array.isArray(pageRecord.items)) return page;

    let pageChanged = false;
    const items = pageRecord.items.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const repository = item as Record<string, unknown>;
      const matchesOwner = (
        Boolean(ownerProfileId) && repository.owner_profile_id === ownerProfileId
      ) || (
        Boolean(ownerUserId)
        && (
          repository.owner_user_id === ownerUserId
          || repository.owner_profile_claimed_user_id === ownerUserId
        )
      );
      if (!matchesOwner || repository.viewer_follows_owner === following) return item;
      pageChanged = true;
      return { ...repository, viewer_follows_owner: following };
    });

    if (!pageChanged) return page;
    feedChanged = true;
    return { ...pageRecord, items };
  });

  return feedChanged ? { ...feed, pages } : cachedFeed;
}

function ActionButton({
  accessibilityLabel,
  active,
  activeColor = REFERENCE_THEME.accent,
  count,
  fillActive = false,
  disabled = false,
  dense = false,
  icon: Icon,
  iconSize = 29,
  label,
  onPress,
  onPressIn,
}: ActionButtonProps) {
  const colour = active ? activeColor : REFERENCE_THEME.text;
  const renderedIconSize = dense ? Math.min(iconSize, 22) : iconSize;
  return (
    <Pressable cssInterop={false}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      aria-pressed={active}
      onPress={onPress}
      onPressIn={onPressIn}
      hitSlop={8}
      style={({ pressed }) => [
        styles.actionButton,
        dense && styles.actionButtonDense,
        pressed && styles.actionPressed,
      ]}
    >
      <View style={[styles.iconShadow, dense && styles.iconShadowDense]}>
        <Icon color={colour} fill={active && fillActive ? colour : 'none'} size={renderedIconSize} strokeWidth={1.9} />
      </View>
      <Text
        style={[
          styles.actionLabel,
          dense && styles.actionLabelDense,
          active && { color: activeColor },
        ]}
      >
        {count ?? label}
      </Text>
    </Pressable>
  );
}

export function RepositoryScreen({
  pageWidth,
  pageHeight,
  repository,
  isActive,
  reactionsEnabled = true,
  commentCount,
  onReadFullPress,
  onOpenReadme,
  onSharePress,
  onSavePress,
  onSaveIntent,
  isSaved = repository.viewerSaved,
  onCommentPress,
  onOwnerPress,
  onRepositoryPress,
  onQueueActivity,
  onOptionsChange,
}: {
  pageWidth: number;
  pageHeight: number;
  repository: RepositoryData;
  isActive?: boolean;
  reactionsEnabled?: boolean;
  isSaved?: boolean;
  commentCount?: number;
  onReadFullPress: (digest?: ReadmeDigest | null) => void;
  onOpenReadme?: () => void;
  onSavePress: () => void;
  onSaveIntent?: () => void;
  onSharePress: () => void;
  onCommentPress: () => void;
  onOwnerPress?: () => void;
  onRepositoryPress?: () => void;
  onQueueActivity?: QueueActivity;
  onOptionsChange?: (open: boolean) => void;
}) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const compact = pageWidth < 360 || pageHeight < 720;
  const [optionsOpen, changeOptions] = React.useState(false);
  if (optionsOpen && isActive === false) changeOptions(false);
  React.useLayoutEffect(() => { onOptionsChange?.(optionsOpen); }, [onOptionsChange, optionsOpen]);

  const serverReaction = repository.viewerReaction ?? null;
  const reactionStateKey = `${repository.serveId ?? 'repository'}:${repository.id}:${repository.feedPosition ?? 'unknown'}`;
  const [localReactionState, setLocalReactionState] = React.useState({
    key: reactionStateKey, baseline: serverReaction, reaction: serverReaction,
  });
  // A Home-level Undo can arrive while this row is retained offscreen.
  if (localReactionState.key !== reactionStateKey || localReactionState.baseline !== serverReaction) {
    setLocalReactionState({ key: reactionStateKey, baseline: serverReaction, reaction: serverReaction });
  }
  const reaction = localReactionState.reaction;
  const serverLiked = serverReaction === 'like';
  const liked = reaction === 'like';
  const disliked = reaction === 'dislike';

  const initialLikes = Number(repository.stats.likes || 0) || 0;
  const likeCount = Math.max(0, initialLikes + Number(liked) - Number(serverLiked));
  const visibleCommentCount = (commentCount ?? Number(repository.stats.comments || 0)) || 0;
  const avatarColor = getAvatarColor(repository.ownerUserId || repository.owner);
  const normalizedOwner = repository.owner.trim().toLocaleLowerCase();
  const viewerGithubHandle = typeof user?.github_handle === 'string'
    ? user.github_handle.trim().toLocaleLowerCase()
    : '';
  const claimedOwnerUserId = repository.ownerProfileClaimedUserId ?? repository.ownerUserId;
  const isViewerOwner = claimedOwnerUserId === user?.user_id
    || (!claimedOwnerUserId && Boolean(viewerGithubHandle) && normalizedOwner === viewerGithubHandle);
  const ownerFollowStateKnown = typeof repository.viewerFollowsOwner === 'boolean';
  const veryNarrow = pageWidth < 330;
  const veryShort = pageHeight < 620;
  const bodyTop = veryShort
    ? Math.max(80, insets.top + 52)
    : compact
      ? Math.max(96, insets.top + 62)
      : Math.max(116, insets.top + 70);
  const actionRailBottom = Math.max(insets.bottom, 10) + 56;
  const outerGutter = veryNarrow ? 10 : 14;
  const bodyLeft = outerGutter + insets.left;
  const outerRight = outerGutter + insets.right;
  const bodyRight = (veryNarrow ? 52 : compact ? 58 : 64) + insets.right;
  const bodyBottom = veryShort ? 14 : compact ? 18 : 22;
  const bodyGap = veryShort ? 3 : compact ? 5 : 14;
  const availableStackWidth = Math.max(pageWidth - bodyLeft - outerRight, 1);
  const availableCardWidth = Math.max(pageWidth - bodyLeft - bodyRight, 1);
  const bodyStyle: StyleProp<ViewStyle> = {
    paddingTop: bodyTop,
    paddingRight: outerRight,
    paddingLeft: bodyLeft,
    gap: bodyGap,
  };

  // Gesture callbacks can run twice before React renders. Read the current
  // reaction synchronously so a repeated double tap never emits an inverse.
  const reactionRef = React.useRef(reaction);
  React.useLayoutEffect(() => { reactionRef.current = reaction; }, [reaction]);
  const setReaction = (next: 'like' | 'dislike' | null) => {
    reactionRef.current = next;
    setLocalReactionState({ key: reactionStateKey, baseline: serverReaction, reaction: next });
  };
  const likeRepository = () => {
    if (reactionRef.current === 'like') return;
    setReaction('like');
    onQueueActivity?.({ repo_id: repository.id, action: FEEDBACK_ACTIONS.like }, true);
  };
  const reactionsAvailable = isActive !== false && reactionsEnabled;
  const toggleLike = () => {
    if (!reactionsAvailable) return;
    if (reactionRef.current === 'like') {
      setReaction(null);
      onQueueActivity?.({ repo_id: repository.id, action: FEEDBACK_ACTIONS.unlike }, true);
    } else likeRepository();
  };
  const changeInterest = (undo: boolean) => {
    if (!reactionsAvailable || undo !== (reactionRef.current === 'dislike')) return;
    changeOptions(false);
    setReaction(undo ? null : 'dislike');
    onQueueActivity?.({ repo_id: repository.id, action: undo ? FEEDBACK_ACTIONS.undislike : FEEDBACK_ACTIONS.dislike }, true);
  };
  const canDoubleTap = reactionsAvailable && !optionsOpen && !disliked;
  const saveSwipe = React.useContext(SaveSwipeGestureContext);
  const interaction = React.useRef({ key: reactionStateKey, enabled: false, like: likeRepository });
  React.useLayoutEffect(() => {
    interaction.current = { key: reactionStateKey, enabled: canDoubleTap, like: likeRepository };
  });
  const doubleTapTask = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => {
    if (doubleTapTask.current !== null) clearTimeout(doubleTapTask.current);
  }, [reactionStateKey]);
  const handleDoubleTap = React.useCallback((_event: unknown, success: boolean) => {
    if (!success) return;
    const key = interaction.current.key;
    if (doubleTapTask.current !== null) clearTimeout(doubleTapTask.current);
    // Let child Pressables finish their second click first. The double tap
    // then has the same like-only result anywhere within the feed surface.
    doubleTapTask.current = setTimeout(() => {
      doubleTapTask.current = null;
      if (interaction.current.key === key && interaction.current.enabled) interaction.current.like();
    }, 0);
  }, []);
  const doubleTap = React.useMemo(() => {
    const gesture = Gesture.Tap()
      .enabled(canDoubleTap)
      .numberOfTaps(2)
      .maxDelay(300)
      .maxDuration(250)
      .maxDistance(12)
      // The header overlays the card; navigation is outside this screen.
      .hitSlop({ top: -(Math.max(insets.top + 6, 40) + 48) })
      .cancelsTouchesInView(false)
      .runOnJS(true)
      // RNGH only stores this event callback; it does not read refs during render.
      // eslint-disable-next-line react-hooks/refs
      .onEnd(handleDoubleTap);
    if (saveSwipe) gesture.simultaneousWithExternalGesture(saveSwipe);
    return gesture;
  }, [canDoubleTap, insets.top, saveSwipe, handleDoubleTap]);

  const handleOwnerFollowingChange = (following: boolean) => {
    const viewerUserId = user?.user_id;
    const ownerUserId = repository.ownerProfileClaimedUserId ?? repository.ownerUserId ?? null;
    const ownerProfileId = repository.ownerProfileId ?? null;
    if (!viewerUserId || (!ownerUserId && !ownerProfileId)) return;
    if (ownerUserId) {
      queryClient.setQueryData(
        followStateQueryKey(getProfileFollowIdentity(null, ownerUserId), viewerUserId),
        following,
      );
    }

    const feedQueryKey = ['feed', viewerUserId] as const;
    queryClient.setQueryData(feedQueryKey, (cachedFeed) =>
      patchOwnerFollowState(cachedFeed, ownerUserId, ownerProfileId, following)
    );
    void queryClient.invalidateQueries({
      queryKey: feedQueryKey,
      exact: true,
      refetchType: 'none',
    });
  };

  if (disliked) {
    return (
      <View style={[styles.hiddenCard, { width: pageWidth, height: pageHeight }]}>
        <CircleMinus size={30} color={REFERENCE_THEME.textSecondary} />
        <Text style={styles.optionTitle} accessibilityLiveRegion="polite">Project hidden</Text>
        <Text numberOfLines={2} style={styles.optionHint}>{repository.fullName}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Undo not interested" disabled={!reactionsAvailable}
          onPress={() => changeInterest(true)} style={styles.restore}>
          <Undo2 color={REFERENCE_THEME.accentLight} size={18} />
          <Text style={styles.restoreText}>Show again</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <GestureDetector gesture={doubleTap} touchAction="pan-y">
    <View style={[styles.screen, { width: pageWidth, height: pageHeight }]}>
      <View style={[styles.body, bodyStyle]}>
        <DescriptionCard
          availableWidth={availableStackWidth}
          repository={repository}
          compact={compact}
        />
        <View style={[
          styles.contentAndActions,
          { paddingRight: bodyRight - outerRight, paddingBottom: bodyBottom, gap: bodyGap },
        ]}>
          <ReadmeCard
            availableWidth={availableCardWidth}
            isActive={reactionsAvailable && !optionsOpen}
            repository={repository}
            onReadFullPress={onReadFullPress}
            onOpenReadme={onOpenReadme}
            compact={compact}
          />

          <View style={[styles.repoDetails, compact && styles.repoDetailsCompact]}>
            <View style={[styles.ownerRow, compact && styles.ownerRowCompact]}>
              <View
                style={[
                  styles.avatar,
                  compact && styles.avatarCompact,
                  { backgroundColor: avatarColor },
                ]}
              >
                <Text pointerEvents="none" style={styles.avatarText}>
                  {getInitials(repository.owner)}
                </Text>
                <Pressable
                  accessibilityLabel={`View ${repository.owner}'s profile`}
                  accessibilityRole="link"
                  hitSlop={6}
                  onPress={onOwnerPress}
                  style={StyleSheet.absoluteFill}
                />
              </View>
              <Pressable cssInterop={false}
                accessibilityLabel={`View ${repository.owner}'s profile`}
                accessibilityRole="link"
                hitSlop={6}
                onPress={onOwnerPress}
                style={({ pressed }) => [styles.ownerHandleButton, pressed && styles.ownerPressed]}
              >
                <Text style={styles.ownerHandle} numberOfLines={1}>{repository.owner}</Text>
              </Pressable>
              {!isViewerOwner ? (
                <FollowButton
                  compact
                  identityKey={repository.owner}
                  isFollowing={repository.viewerFollowsOwner === true}
                  neutral
                  onFollowingChange={handleOwnerFollowingChange}
                  onFollowingCommitted={(following) => onQueueActivity?.({
                    repo_id: repository.id,
                    action: following ? FEEDBACK_ACTIONS.follow : FEEDBACK_ACTIONS.unfollow,
                  }, true)}
                  stateKnown={ownerFollowStateKnown}
                  targetProfileId={repository.ownerProfileId}
                  targetUserId={repository.ownerUserId}
                />
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={`More options for ${repository.name}`}
                accessibilityHint="See why this project is recommended or hide it from Home"
                disabled={!reactionsAvailable} onPress={() => changeOptions(true)}
                style={({pressed}) => [styles.more, pressed && styles.ownerPressed]}>
                <Ellipsis color={REFERENCE_THEME.text} size={24} />
              </Pressable>
            </View>

            <Pressable cssInterop={false}
              accessibilityHint="Opens the repository detail inside Weave"
              accessibilityLabel={`View ${repository.name} repository details`}
              accessibilityRole="link"
              disabled={!onRepositoryPress}
              onPress={onRepositoryPress}
              style={({ pressed }) => [
                styles.repoTitleButton,
                styles.repoTitleSpacing,
                compact && styles.repoTitleSpacingCompact,
                pressed && styles.ownerPressed,
              ]}
            >
              <Text
                style={[styles.repoTitle, compact && styles.repoTitleCompact]}
                numberOfLines={2}
              >
                {repository.name}
              </Text>
              {onRepositoryPress ? (
                <ChevronRight
                  color={REFERENCE_THEME.textSecondary}
                  size={compact ? 17 : 19}
                  strokeWidth={2}
                  style={styles.repoTitleChevron}
                />
              ) : null}
            </Pressable>
            <ScrollView
              style={[
                styles.descriptionScroller,
                compact && styles.descriptionScrollerCompact,
              ]}
              nestedScrollEnabled
              directionalLockEnabled
              bounces={false}
              overScrollMode="never"
              showsVerticalScrollIndicator={false}
            >
              <Text style={[styles.description, compact && styles.descriptionCompact]}>
                {repository.description}
              </Text>
            </ScrollView>

            <View style={styles.repoStats}>
              <View
                accessible
                accessibilityLabel={`${formatCount(repository.stats.stars)} GitHub stars`}
                accessibilityRole="text"
                style={styles.statButton}
              >
                <Star
                  size={17}
                  color={REFERENCE_THEME.text}
                  fill="none"
                  strokeWidth={1.9}
                />
                <Text style={styles.statText}>
                  {formatCount(repository.stats.stars)}
                </Text>
              </View>
              <View
                accessible
                accessibilityLabel={`${formatCount(repository.stats.forks)} GitHub forks`}
                accessibilityRole="text"
                style={styles.statButton}
              >
                <GitFork size={16} color={REFERENCE_THEME.text} strokeWidth={1.9} />
                <Text style={styles.statText}>{formatCount(repository.stats.forks)}</Text>
              </View>
              <View accessibilityLabel={`${formatCount(repository.stats.views)} views`} style={styles.statButton}>
                <Eye size={16} color={REFERENCE_THEME.text} strokeWidth={1.9} />
                <Text style={styles.statText}>{formatCount(repository.stats.views)}</Text>
              </View>
              <View accessibilityLabel={`${formatCount(repository.stats.openIssues)} open issues`} style={styles.statButton}>
                <CircleAlert size={16} color={REFERENCE_THEME.text} strokeWidth={1.9} />
                <Text style={styles.statText}>{formatCount(repository.stats.openIssues)}</Text>
              </View>
            </View>
          </View>

          <ScrollView
            bounces={false}
            directionalLockEnabled
            nestedScrollEnabled
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.actionRailContent,
              { gap: veryShort ? 6 : compact ? 12 : 19 },
            ]}
            style={[
              styles.actionRail,
              {
                bottom: actionRailBottom,
                width: veryShort ? 44 : 48,
              },
            ]}
          >
            <ActionButton
              accessibilityLabel={liked ? 'Unlike repository' : 'Like repository'}
              active={liked}
              disabled={!reactionsAvailable}
              count={formatCount(String(likeCount))}
              dense={veryShort}
              activeColor={REFERENCE_THEME.danger}
              fillActive
              icon={Heart}
              onPress={toggleLike}
            />
            <ActionButton
              accessibilityLabel="Open comments"
              count={formatCount(String(visibleCommentCount))}
              dense={veryShort}
              icon={MessageCircle}
              onPress={onCommentPress}
            />
            <ActionButton
              accessibilityLabel={isSaved ? 'Saved, edit Lists' : 'Save repository'}
              active={isSaved}
              fillActive
              dense={veryShort}
              icon={Bookmark}
              label={isSaved ? 'Saved' : 'Save'}
              onPressIn={onSaveIntent}
              onPress={onSavePress}
            />
            <ActionButton
              accessibilityLabel="Share repository"
              dense={veryShort}
              icon={ShareIcon}
              iconSize={28}
              label="Share"
              onPress={onSharePress}
            />
          </ScrollView>
        </View>
      </View>
      {optionsOpen && <ActionSheet title={repository.fullName} onClose={() => changeOptions(false)}>
        <RecommendationReason source={repository.recommendationSource} />
        <Pressable accessibilityRole="button" accessibilityLabel="Not interested in this repository"
          accessibilityHint="Hide this project from Home. You can undo this."
          style={({pressed}) => [styles.option, pressed && styles.ownerPressed]} onPress={() => changeInterest(false)}>
          <CircleMinus color={REFERENCE_THEME.text} size={23} />
          <View style={styles.optionCopy}>
            <Text style={styles.optionTitle}>Not interested</Text>
            <Text style={styles.optionHint}>Hide this project from Home. You’ll still find it in search.</Text>
          </View>
        </Pressable>
      </ActionSheet>}
    </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  more: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginLeft: 'auto' },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, minHeight: 56 },
  optionCopy: { flex: 1, gap: 4 },
  optionTitle: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 17, lineHeight: 23 },
  optionHint: { color: REFERENCE_THEME.textPrimary, fontFamily: 'NataSans-Regular', fontSize: 14, lineHeight: 20 },
  hiddenCard: { backgroundColor: REFERENCE_THEME.background, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24 },
  restore: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, minHeight: 48,
    borderRadius: 24, backgroundColor: REFERENCE_THEME.surface },
  restoreText: { color: REFERENCE_THEME.accentLight, fontSize: 15, fontFamily: 'NataSans-SemiBold' },
  screen: {
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: REFERENCE_THEME.background,
  },
  body: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'column',
  },
  contentAndActions: {
    flex: 1,
    minHeight: 0,
  },
  ownerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    maxWidth: '100%',
    gap: 7,
  },
  ownerRowCompact: {
    gap: 6,
  },
  repoDetails: {
    marginTop: 'auto',
    paddingTop: 8,
    gap: 14,
  },
  repoDetailsCompact: {
    paddingTop: 5,
    gap: 8,
  },
  repoTitleButton: {
    minWidth: 0,
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: 4,
    maxWidth: '100%',
  },
  avatar: {
    width: 37,
    height: 37,
    borderRadius: 18.5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarCompact: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  avatarText: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 13,
    lineHeight: 18,
  },
  ownerHandle: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 14.5,
    lineHeight: 19,
    letterSpacing: -0.2,
  },
  ownerHandleButton: {
    flexShrink: 1,
    minWidth: 0,
  },
  ownerPressed: {
    opacity: 0.65,
    transform: [{ scale: 0.97 }],
  },
  repoTitleChevron: {
    flexShrink: 0,
  },
  repoTitle: {
    minWidth: 0,
    flexShrink: 1,
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 25,
    lineHeight: 29,
    letterSpacing: -0.7,
  },
  repoTitleSpacing: {
    marginTop: -6,
  },
  repoTitleCompact: {
    fontSize: 19,
    lineHeight: 23,
  },
  repoTitleSpacingCompact: {
    marginTop: -3,
  },
  descriptionScroller: {
    maxHeight: 42,
    marginTop: -6,
  },
  descriptionScrollerCompact: {
    maxHeight: 32,
    marginTop: -3,
  },
  description: {
    color: 'rgba(235,235,245,0.72)',
    fontFamily: 'NataSans-Regular',
    fontSize: 14,
    lineHeight: 21,
    letterSpacing: -0.1,
  },
  descriptionCompact: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  repoStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 14,
    rowGap: 4,
  },
  statButton: {
    minWidth: 34,
    flexDirection: 'column',
    alignItems: 'center',
    gap: 2,
  },
  statText: {
    color: 'rgba(255,255,255,0.92)',
    fontFamily: 'NataSans-SemiBold',
    fontSize: 13,
    lineHeight: 17,
  },
  actionRail: {
    position: 'absolute',
    top: 0,
    right: 0,
    zIndex: 5,
  },
  actionRailContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingTop: 8,
  },
  actionButton: {
    minWidth: 40,
    alignItems: 'center',
    gap: 4,
  },
  actionButtonDense: {
    minWidth: 34,
    gap: 2,
  },
  actionPressed: {
    transform: [{ scale: 0.86 }],
  },
  iconShadow: {
    width: 40,
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.55,
    shadowRadius: 8,
    elevation: 3,
  },
  iconShadowDense: {
    width: 34,
  },
  actionLabel: {
    width: 40,
    color: 'rgba(255,255,255,0.92)',
    fontFamily: 'NataSans-SemiBold',
    fontSize: 11.5,
    lineHeight: 15,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
    textAlign: 'center',
  },
  actionLabelDense: {
    width: 34,
    fontSize: 9.5,
    lineHeight: 12,
  },
});
