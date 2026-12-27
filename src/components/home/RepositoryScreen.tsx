import type { ReadmeDigest } from '@/models/readme-digest';
import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Pressable,
  useWindowDimensions,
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
  CircleMinus,
  Undo2,
  Eye,
  GitFork,
  MessageCircle,
  Forward as ShareIcon,
  Star,
  Bookmark,
  BookOpen,
  Heart,
} from 'lucide-react-native';

import { RecommendationReason } from './RecommendationReason';
import { REFERENCE_THEME } from '@/constants/theme';
import { useAuth } from '@/store/AuthContext';
import { getAvatarColor } from '@/utils/avatar-color';
import {
  followStateQueryKey,
  getProfileFollowIdentity,
} from '@/utils/follow-state';
import type { RepositoryData } from '../../data/repositories';
import DescriptionCard, { SaveSwipeGestureContext, stackHeight } from './DescriptionCard';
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
  label,
  onPress,
  onPressIn,
}: ActionButtonProps) {
  const colour = active ? activeColor : REFERENCE_THEME.text;
  return (
    <Pressable cssInterop={false}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      aria-pressed={active}
      onPress={onPress}
      onPressIn={onPressIn}
      style={({ pressed }) => [
        styles.actionButton,
        dense && styles.actionButtonDense,
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.iconShadow, dense && styles.iconShadowDense]}>
        <Icon color={colour} fill={active && fillActive ? colour : 'none'} size={24} strokeWidth={1.9} />
      </View>
      <Text numberOfLines={1}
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
  footerAccessory,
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
  footerAccessory?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { fontScale: deviceScale } = useWindowDimensions();
  // Browser text enlargement can change line boxes without changing the viewport.
  const [ownerLine, setOwnerLine] = React.useState(0);
  const fontScale = Math.max(deviceScale, ownerLine / 22);
  const usableHeight = pageHeight - insets.top;
  const compact = pageWidth < 360 || usableHeight < 700 || fontScale > 1.25;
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
  const veryNarrow = pageWidth < 350;
  // At large text sizes, give up metadata before the reading area.
  const minimal = usableHeight < 450 || (fontScale > 1.9 && usableHeight < 510);
  const hideStack = usableHeight < 492 || (fontScale > 1.25 && usableHeight < 580) || fontScale > 1.9;
  const veryShort = minimal || usableHeight < 610 || fontScale > 1.25;
  const tight = usableHeight < 540 || (usableHeight < 690 && fontScale > 1.25) || fontScale > 1.9;
  const bodyTop = insets.top + (minimal ? 64 : veryShort ? 72 : compact ? 80 : 100);
  const outerGutter = veryNarrow ? 12 : 16;
  const bodyLeft = outerGutter + insets.left;
  const outerRight = outerGutter + insets.right;
  const railWidth = Math.max(48, Math.min(76, Math.round(46 * fontScale)));
  const railGap = compact ? 4 : 8;
  const bodyGap = veryShort ? 4 : compact ? 8 : 12;
  // Keep the full project text in the detail view and in the accessible link.
  const purpose = repository.description?.match(/^.*?[.!?](?=\s)/)?.[0] ?? repository.description;
  const technologies = repository.languages.length
    ? repository.languages
    : repository.primaryLanguage ? [repository.primaryLanguage] : [];
  const showStack = !hideStack && technologies.length > 0;
  const availableStackWidth = Math.max(pageWidth - bodyLeft - outerRight, 1);
  const availableCardWidth = Math.max(availableStackWidth - railWidth - railGap, 1);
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
    setReaction(undo ? null : 'dislike');
    onQueueActivity?.({ repo_id: repository.id, action: undo ? FEEDBACK_ACTIONS.undislike : FEEDBACK_ACTIONS.dislike }, true);
  };
  const canDoubleTap = reactionsAvailable && !disliked;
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
      .hitSlop({ top: -(Math.max(insets.top + 6, 40) + 48), bottom: -96 })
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

  const owner = (
    <View style={[styles.ownerRow, compact && styles.ownerRowCompact]}>
      <Pressable cssInterop={false}
        accessibilityLabel={`View ${repository.owner}'s profile`}
        accessibilityRole="link"
        onPress={onOwnerPress}
        style={({ pressed }) => [styles.ownerHandleButton, pressed && styles.pressed]}
      >
        <View aria-hidden style={[styles.avatar, compact && styles.avatarCompact, { backgroundColor: avatarColor }]}>
          <Text style={styles.avatarText} maxFontSizeMultiplier={1.25}>{getInitials(repository.owner)}</Text>
        </View>
        <Text style={styles.ownerHandle} numberOfLines={1}
          onLayout={event => setOwnerLine(event.nativeEvent.layout.height)}>{repository.owner}</Text>
      </Pressable>
      {!isViewerOwner ? (
        <FollowButton
          compact
          identityKey={repository.owner}
          isFollowing={repository.viewerFollowsOwner === true}
          neutral
          style={{ width: Math.round(76 * fontScale) }}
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
    </View>
  );

  const actions = (
    <>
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
        label="Share"
        onPress={onSharePress}
      />
      {minimal && onOpenReadme && repository.hasReadme !== false && (
        <ActionButton accessibilityLabel={`Open README for ${repository.name}`} dense icon={BookOpen}
          label="README" onPress={onOpenReadme} />
      )}
    </>
  );

  return (
    <GestureDetector gesture={doubleTap} touchAction="pan-y">
    <View style={[styles.screen, { width: pageWidth, height: pageHeight }]}>
      <View style={[styles.body, bodyStyle]}>
        <View style={[styles.repoDetails, !veryShort && styles.spacedDetails]}>
          <Pressable cssInterop={false}
            accessibilityHint="Opens the repository detail inside Weave"
            accessibilityLabel={`View ${repository.name} repository details`}
            accessibilityValue={repository.description ? { text: repository.description } : undefined}
            accessibilityRole="link"
            disabled={!onRepositoryPress}
            onPress={onRepositoryPress}
            style={({ pressed }) => [
              styles.repoTitleButton,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.titleRow}>
              <Text style={[styles.repoTitle, compact && styles.repoTitleCompact]} numberOfLines={1}>
                {repository.name}
              </Text>
              {onRepositoryPress ? (
                <ChevronRight style={{ flexShrink: 0 }} color={REFERENCE_THEME.textSecondary} size={compact ? 19 : 23} />
              ) : null}
            </View>
            {purpose ? (
              <Text style={styles.description} numberOfLines={1}>
                {purpose}
              </Text>
            ) : null}
          </Pressable>

          {!tight && <View style={styles.repoStats}>
            <View
              accessible
              accessibilityLabel={`${formatCount(repository.stats.stars)} GitHub stars`}
              accessibilityRole="text"
              style={styles.statButton}
            >
              <Star
                size={17}
                color="#F7C961"
                fill="#F7C961"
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
          </View>}
        </View>

        {minimal ? (
          <View style={styles.shortActions}>{actions}</View>
        ) : (
          <View style={[styles.contentAndActions, { gap: railGap }]}>
            <ReadmeCard
              availableWidth={availableCardWidth}
              fontScale={fontScale}
              isActive={reactionsAvailable && !disliked}
              repository={repository}
              onReadFullPress={onReadFullPress}
              onOpenReadme={onOpenReadme}
              compact={compact}
            />
            <View style={[styles.actionRail, {
              width: railWidth,
              gap: veryShort ? 0 : compact ? 6 : 10,
              // Split extra height around the actions without depending on each project’s metadata.
              paddingBottom: (veryShort ? 0 : Math.max(0, (usableHeight - 636) / 2))
                + (!hideStack && !showStack ? stackHeight(compact) + bodyGap : 0),
            }]}>
              {actions}
            </View>
          </View>
        )}
        {showStack && (
          <DescriptionCard
            availableWidth={availableStackWidth}
            technologies={technologies}
            breakdown={repository.languageBreakdown}
            totalSize={repository.languageTotalSize}
            compact={compact}
          />
        )}
        <View style={[styles.footer, usableHeight < 340 && styles.footerWide]}>
          {owner}
          <View style={styles.feedback}>
            <View style={styles.reason}>
              {footerAccessory ?? (!minimal && <RecommendationReason source={repository.recommendationSource} />)}
            </View>
            <Pressable cssInterop={false} accessibilityRole="button"
              accessibilityLabel={disliked ? 'Undo not interested' : 'Not interested in this repository'}
              accessibilityHint={disliked ? 'Remove this preference' : 'Move to the next project and show fewer like this'}
              disabled={!reactionsAvailable}
              onPress={() => changeInterest(disliked)}
              style={({ pressed }) => [styles.interest, pressed && styles.pressed]}>
              <View style={styles.interestChip}>
                {disliked ? <Undo2 color={REFERENCE_THEME.accentLight} size={16} />
                  : <CircleMinus color={REFERENCE_THEME.textStrong} size={16} />}
                <Text style={[styles.interestText, disliked && styles.undoText]}>
                  {disliked ? 'Undo' : 'Not interested'}
                </Text>
              </View>
            </Pressable>
          </View>
        </View>
      </View>
    </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  footer: { marginTop: 'auto' },
  footerWide: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  feedback: { flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  reason: { flex: 1 },
  interest: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'flex-end' },
  interestChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 16,
    paddingHorizontal: 10, paddingVertical: 6, backgroundColor: REFERENCE_THEME.surface,
  },
  interestText: { color: REFERENCE_THEME.textStrong, fontSize: 13, lineHeight: 18, fontFamily: 'NataSans-Medium' },
  undoText: { color: REFERENCE_THEME.accentLight },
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
    flexDirection: 'row', flex: 1,
    minHeight: 0,
  },
  shortActions: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around',
    paddingBottom: 2, minHeight: 48,
  },
  ownerRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexShrink: 1, minHeight: 48,
  },
  ownerRowCompact: { gap: 8 },
  repoDetails: { gap: 4 },
  spacedDetails: { gap: 9 },
  repoTitleButton: { minWidth: 0, gap: 4, minHeight: 48, justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  avatar: {
    width: 36, height: 36, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
  },
  avatarCompact: { width: 32, height: 32, borderRadius: 16 },
  avatarText: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-Bold', fontSize: 13, lineHeight: 18 },
  ownerHandle: {
    flexShrink: 1, color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 16, lineHeight: 22,
  },
  ownerHandleButton: {
    minHeight: 48, flexShrink: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9,
  },
  pressed: { opacity: 0.65 },
  repoTitle: {
    minWidth: 0, flexShrink: 1, color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold', fontSize: 26, lineHeight: 32, letterSpacing: -0.7,
  },
  repoTitleCompact: { fontSize: 23, lineHeight: 28 },
  description: {
    color: REFERENCE_THEME.textStrong, fontFamily: 'NataSans-Regular', fontSize: 15, lineHeight: 22,
  },
  repoStats: {
    flexDirection: 'row', alignItems: 'center', columnGap: 16, minHeight: 22,
  },
  statButton: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5 },
  statText: { color: REFERENCE_THEME.textStrong, fontFamily: 'NataSans-Medium', fontSize: 13, lineHeight: 18 },
  actionRail: { alignItems: 'center', justifyContent: 'flex-end' },
  actionButton: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
  },
  actionButtonDense: {
    gap: 2,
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
    color: 'rgba(255,255,255,0.92)',
    fontFamily: 'NataSans-SemiBold',
    fontSize: 12,
    lineHeight: 16,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
    textAlign: 'center',
  },
  actionLabelDense: {
    fontSize: 11,
    lineHeight: 14,
  },
});
