import { useRepositoryReadme } from '@/hooks/use-repository-readme';
import { repositoryPreview } from '@/services/repositoryPreview';
import { useRepositoryReadmeSummary } from '@/hooks/use-repository-readme-summary';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {authSessionLifecycle} from '@/api/session-lifecycle';
import {takeFeedNavigation,type FeedNavigationAttribution} from '@/services/feedImpressionAttribution';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  CircleAlert,
  ExternalLink,
  Eye,
  GitFork,
  Share2,
  Star,
  ThumbsUp,
} from 'lucide-react-native';

import {
  fetchRepositoryMetadata,
  repositoryDetailQueryKey,
  repositoryMetadataQueryKey,
} from '@/api/repositories';
import { ExcerptImage } from '@/components/home/ExcerptImage';
import { ReadmePopup } from '@/components/home/ReadmePopup';
import { SavePopup } from '@/components/home/save-popup';
import { ShareRepositorySheet } from '@/components/home/share-repository-sheet';
import { REFERENCE_THEME } from '@/constants/theme';
import type { RepositoryDetail } from '@/models/repository';
import { queueActivityForViewer } from '@/services/activityOutboxClient';
import { useAuth } from '@/store/AuthContext';
import { formatCompactCount } from '@/utils/format-count';
import { prepareReadmePreview, prepareReadmeSummaryDocument } from '@/utils/readme';
import { openRepositoryOnGitHub } from '@/services/repositoryGithubOpen';

type ActionProps = {
  accessibilityLabel: string;
  active?: boolean;
  icon: typeof Bookmark;
  label: string;
  onPress: () => void;
};

function DetailAction({
  accessibilityLabel,
  active = false,
  icon: Icon,
  label,
  onPress,
}: ActionProps) {
  return (
    <Pressable cssInterop={false}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        active && styles.actionActive,
        pressed && styles.pressed,
      ]}
    >
      <Icon
        color={active ? '#07130A' : REFERENCE_THEME.text}
        fill={active && Icon === Bookmark ? '#07130A' : 'none'}
        size={19}
        strokeWidth={2}
      />
      <Text style={[styles.actionLabel, active && styles.actionLabelActive]}>{label}</Text>
    </Pressable>
  );
}

function Stat({ icon: Icon, label, value }: {
  icon: typeof Star;
  label: string;
  value: number | string;
}) {
  return (
    <View accessible accessibilityLabel={`${formatCompactCount(Number(value))} ${label}`} style={styles.stat}>
      <Icon color={REFERENCE_THEME.textSecondary} size={17} strokeWidth={1.9} />
      <Text style={styles.statValue}>{formatCompactCount(Number(value))}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace('/(tabs)/home');
}

export function RepositoryDetailScreen({ repositoryId,navigationToken }: { repositoryId: string;navigationToken?:string }) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { user, isLoading: isAuthLoading } = useAuth();
  const viewerUserId = user?.user_id;
  const queryClient = useQueryClient();
  const renderGeneration=authSessionLifecycle.currentGeneration();
  const [origin,setOrigin]=useState<FeedNavigationAttribution|null>(null);
  const consumedOrigin=useRef('');
  useEffect(()=>{
    const key=`${viewerUserId??''}:${repositoryId}:${navigationToken??''}:${renderGeneration}`;
    if(consumedOrigin.current===key)return;consumedOrigin.current=key;
    setOrigin(viewerUserId?takeFeedNavigation(queryClient,viewerUserId,repositoryId,navigationToken,renderGeneration):null);
  },[navigationToken,queryClient,renderGeneration,repositoryId,viewerUserId]);
  const attribution=origin&&origin.ownerId===viewerUserId&&origin.repoId===repositoryId&&origin.generation===renderGeneration?origin:null;

  const membershipScope = `${viewerUserId ?? ''}:${repositoryId}:${renderGeneration}`;
  const currentMembershipScope = useRef(membershipScope);
  useLayoutEffect(() => { currentMembershipScope.current = membershipScope; }, [membershipScope]);
  const [confirmedMembership, setConfirmedMembership] = useState<{scope: string; listIds: string[]; saved: boolean} | null>(null);
  const confirmedMembershipRef = useRef(confirmedMembership);

  const [saveVisible, setSaveVisible] = useState(false);
  const [shareVisible, setShareVisible] = useState(false);
  const [readmeVisible, setReadmeVisible] = useState(false);
  const [summaryVisible, setSummaryVisible] = useState(false);
  const [githubOpenFailedFor, setGithubOpenFailedFor] = useState<string | null>(null);

  const repositoryQuery = useQuery<RepositoryDetail>({
    queryKey: repositoryMetadataQueryKey(repositoryId, viewerUserId),
    enabled: Boolean(repositoryId && viewerUserId),
    queryFn: async ({ signal }) => {
      authSessionLifecycle.assertCurrent(renderGeneration);
      const confirmationAtStart = confirmedMembershipRef.current;
      if (!viewerUserId) throw new Error('Your session has expired. Please sign in again.');
      const detail = await fetchRepositoryMetadata(repositoryId, viewerUserId, signal);
      authSessionLifecycle.assertCurrent(renderGeneration);
      const confirmed = confirmedMembershipRef.current;
      // A request begun before a confirmed mutation can return its old snapshot.
      // Keep the complete response, but retain the newer membership confirmation.
      return confirmed && confirmed !== confirmationAtStart && confirmed.scope === membershipScope
        ? {...detail, selectedListIds: confirmed.listIds, viewerSaved: confirmed.saved}
        : detail;
    },
    staleTime: 60_000,
    retry: (failures, error) => ![400,401,403,404,410].includes((error as {status?:number}).status ?? 0) && failures < 1,
    placeholderData: () => repositoryPreview(queryClient, viewerUserId, repositoryId),
  });

  const detailStatus = (repositoryQuery.error as { status?: number } | null)?.status ?? 0;
  const terminalDetailError = repositoryQuery.isError && [400, 401, 403, 404, 410].includes(detailStatus);
  const preview = terminalDetailError ? undefined : repositoryPreview(queryClient, viewerUserId, repositoryId);
  const partialDetail = repositoryQuery.isPlaceholderData || Boolean(!repositoryQuery.data && preview);
  const detail = terminalDetailError ? undefined : repositoryQuery.data ?? preview;
  const repository = useMemo(() => detail && partialDetail && confirmedMembership?.scope === membershipScope
    ? {...detail, selectedListIds: confirmedMembership.listIds, viewerSaved: confirmedMembership.saved}
    : detail, [confirmedMembership, detail, membershipScope, partialDetail]);
  const summaryQuery = useRepositoryReadmeSummary(repository, !saveVisible && !shareVisible && !readmeVisible && !summaryVisible);
  const readmeQuery = useRepositoryReadme(repository,readmeVisible || summaryVisible);
  const document = readmeQuery.data ?? (readmeQuery.terminalError && repository ? {...repository,readmeFull:null} : repository);
  const matchingMedia = document?.contentVersion === (summaryQuery.digest?.content_version ?? repository?.contentVersion)
    && (!summaryQuery.digest?.content_hash || document?.contentHash === summaryQuery.digest.content_hash);
  const contentWidth = Math.min(Math.max(width - 32, 0), 720);
  const preparedSummary = prepareReadmePreview({
    digest:summaryQuery.digest,summary:repository?.readmeSummary,description:repository?.description,
    fullReadme:repository?.readmeFull,summarySource:repository?.summarySource,
  });
  const excerpt = preparedSummary.source !== 'summary' && repository?.contentVersion != null
    && summaryQuery.data?.content_version === repository.contentVersion ? summaryQuery.data.excerpt : null;
  const summary = preparedSummary.source==='summary' ? summaryQuery.digest?.overview || preparedSummary.markdown
    : excerpt ? excerpt
    : summaryQuery.isError ? 'Couldn’t load the README summary.'
      : summaryQuery.data?.status === 'processing' ? 'Summary in progress.'
      : summaryQuery.data?.status === 'pending' ? 'No preview available yet.'
        : summaryQuery.data?.status === 'failed' ? 'README summary unavailable.'
        : summaryQuery.isLoading ? 'Loading README summary…' : preparedSummary.markdown;
  const canRead = Boolean(repository?.hasReadme || repository?.readmeFull || partialDetail);
  const membership = repository?.selectedListIds.length ?? 0;
  const languages = useMemo(() => repository?.languages ?? [], [repository?.languages]);

  const readmeSource = useMemo(() => ({
    fullName: document?.fullName ?? '', githubUrl: document?.githubUrl ?? '',
    readmeBaseUrl: document?.readmeBaseUrl, readmeDefaultBranch: document?.readmeDefaultBranch,
    readmeSourcePath: document?.readmeSourcePath,
  }), [document?.fullName, document?.githubUrl, document?.readmeBaseUrl,
    document?.readmeDefaultBranch, document?.readmeSourcePath]);

  const queueActivity = useCallback(async (action: 'share' | 'github_open') => {
    if (!viewerUserId || !repository || !authSessionLifecycle.isCurrent(renderGeneration)) return;
    await queueActivityForViewer(viewerUserId, { repo_id: repository.id, action,
      ...(attribution?{session_id:attribution.sessionId,serve_id:attribution.serveId,position:attribution.position,
        ...(attribution.original?{impression_event_id:attribution.original.eventId}:{})}:{}),
    });
  }, [attribution,renderGeneration,repository, viewerUserId]);

  const handleListMembershipsChanged = useCallback((listIds: string[], saved: boolean) => {
    if (!viewerUserId || currentMembershipScope.current !== membershipScope || !authSessionLifecycle.isCurrent(renderGeneration)) return;
    const confirmed = {scope: membershipScope, listIds: [...listIds], saved};
    confirmedMembershipRef.current = confirmed;
    setConfirmedMembership(confirmed);
    queryClient.setQueriesData<RepositoryDetail>(
      {queryKey:repositoryDetailQueryKey(repositoryId, viewerUserId)},
      (current) => current
        ? { ...current, selectedListIds: listIds, viewerSaved: saved }
        : current,
    );
  }, [membershipScope, queryClient, renderGeneration, repositoryId, viewerUserId]);

  const openGithub = useCallback(async () => {
    if (!repository) return;
    setGithubOpenFailedFor(null);
    const opened = await openRepositoryOnGitHub(repository.id, repository.githubUrl, {
      open: (url) => Linking.openURL(url),
      platform: Platform.OS,
      browser: Platform.OS === 'web' && typeof window !== 'undefined' ? window : undefined,
      onOpened: () => queueActivity('github_open'),
    });
    if (!opened) setGithubOpenFailedFor(repository.id);
  }, [queueActivity, repository]);

  if (isAuthLoading || (repositoryQuery.isLoading && !repository)) {
    return (
      <View style={[styles.stateScreen, { paddingTop: insets.top }]}>
        <ActivityIndicator color={REFERENCE_THEME.accent} size="large" />
        <Text accessibilityLiveRegion="polite" style={styles.stateBody}>Loading repository…</Text>
      </View>
    );
  }

  if (!repository || !repositoryId) {
    const canRetry = Boolean(repositoryId) && !terminalDetailError;
    const backLabel = router.canGoBack() ? 'Go back' : 'Go to Home';
    return (
      <ScrollView style={styles.statePage} contentContainerStyle={[styles.stateScreen, {
        paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
      }]}>
        <Text accessibilityRole="header" style={styles.stateTitle}>
          {canRetry ? 'Couldn’t load this repository' : 'Repository unavailable'}
        </Text>
        <Text accessibilityRole="alert" style={styles.stateBody}>
          {canRetry ? 'Check your connection and try again.'
            : detailStatus === 401 ? 'Sign in again to view this repository.'
            : 'This link may be out of date, or the project may no longer be public.'}
        </Text>
        <View style={styles.stateActions}>
          <Pressable accessibilityRole="button" onPress={goBack}
            style={canRetry ? styles.secondaryButton : styles.retryButton}>
            <Text style={canRetry ? styles.secondaryButtonLabel : styles.retryLabel}>{backLabel}</Text>
          </Pressable>
          {canRetry && (
            <Pressable accessibilityRole="button" onPress={() => void repositoryQuery.refetch()} style={styles.retryButton}>
              <Text style={styles.retryLabel}>Try again</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>
    );
  }

  return (
    <View style={styles.screen}>
      <View style={[styles.header, {
        paddingTop: Math.max(insets.top, 12),
        paddingHorizontal: Math.max(16, (width - contentWidth) / 2),
      }]}>
        <Pressable cssInterop={false}
          accessibilityLabel="Back"
          accessibilityRole="button"
          hitSlop={10}
          onPress={goBack}
          style={({ pressed }) => [styles.headerButton, pressed && styles.pressed]}
        >
          <ArrowLeft color={REFERENCE_THEME.text} size={22} />
        </Pressable>
        <View style={styles.actionRow}>
          <DetailAction
            accessibilityLabel={repository.viewerSaved ? 'Manage saved Lists' : 'Save repository to Lists'}
            active={repository.viewerSaved}
            icon={Bookmark}
            label={repository.viewerSaved ? 'Saved' : 'Save'}
            onPress={() => setSaveVisible(true)}
          />
          <DetailAction
            accessibilityLabel="Share repository"
            icon={Share2}
            label="Share"
            onPress={() => setShareVisible(true)}
          />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom + 32, 48), width: contentWidth },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Text accessibilityRole="header" selectable style={styles.fullName}>{repository.fullName}</Text>
          <Text selectable style={styles.description}>
            {repository.description || 'No repository description is available.'}
          </Text>
          <View style={styles.stats}>
            <Stat icon={Star} label="stars" value={repository.stats.stars} />
            <Stat icon={GitFork} label="forks" value={repository.stats.forks} />
            <Stat icon={CircleAlert} label="issues" value={repository.stats.openIssues} />
            <Stat icon={Eye} label="views" value={repository.stats.views} />
            <Stat icon={ThumbsUp} label="likes" value={repository.stats.likes} />
          </View>
        </View>

        {partialDetail && (repositoryQuery.isError ? (
          <View style={styles.tags}>
            <Text accessibilityRole="alert" style={styles.sectionBody}>Showing a preview. Couldn’t load the latest details.</Text>
            <Pressable accessibilityRole="button" onPress={() => void repositoryQuery.refetch()} style={styles.readmeButton}>
              <Text style={styles.readmeButtonLabel}>Retry details</Text>
            </Pressable>
          </View>
        ) : (
          <Text accessibilityLiveRegion="polite" style={styles.sectionBody}>Loading details…</Text>
        ))}
        {repository.viewerSaved && (
          <Text style={styles.membershipText}>
            {membership ? `Saved in ${membership} ${membership === 1 ? 'List' : 'Lists'}` : 'Saved in Weave'}
          </Text>
        )}
        <View style={styles.readingActions}>
          {canRead && (
            <Pressable cssInterop={false}
              accessibilityRole="button"
              accessibilityLabel="View full README"
              onPress={() => setReadmeVisible(true)}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <BookOpen color="#07130A" size={18} />
              <Text style={styles.primaryLabel}>View README</Text>
            </Pressable>
          )}
          <Pressable cssInterop={false}
            accessibilityHint="Leaves Weave and opens GitHub"
            accessibilityLabel={`Open ${repository.fullName} on GitHub`}
            accessibilityRole="link"
            onPress={() => void openGithub()}
            style={({ pressed }) => [styles.githubButton, pressed && styles.pressed]}
          >
            <Text style={styles.githubButtonLabel}>Open on GitHub</Text>
            <ExternalLink color={REFERENCE_THEME.text} size={16} />
          </Pressable>
        </View>
        {githubOpenFailedFor === repository.id && (
          <Text accessibilityRole="alert" style={styles.sectionBody}>Unable to open GitHub. Please try again.</Text>
        )}
        {!canRead && <Text style={styles.sectionBody}>No README is available for this repository.</Text>}

        {(canRead || preparedSummary.source === 'summary') && <View style={styles.section}>
          <Text style={styles.sectionTitle}>{excerpt ? 'README excerpt' : 'README summary'}</Text>
          {excerpt && summaryQuery.data?.poster && (
            <ExcerptImage poster={summaryQuery.data.poster} height={Math.min(220, contentWidth * 0.5)} />
          )}
          <Text selectable style={styles.summary}>{summary}</Text>
          {preparedSummary.source==='summary' ? (
            <Pressable accessibilityRole="button" accessibilityLabel={`Read more about ${repository.name}`}
              accessibilityHint="Opens the complete structured README summary"
              onPress={() => setSummaryVisible(true)} style={styles.readmeButton}>
              <Text style={styles.readmeButtonLabel}>Read more</Text>
            </Pressable>
          ) : summaryQuery.canCheck ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Check README summary again"
              accessibilityHint="Checks whether a summary is available" onPress={() => void summaryQuery.refetch()} style={styles.readmeButton}>
              <Text style={styles.readmeButtonLabel}>Check again</Text>
            </Pressable>
          ) : null}
        </View>}

        {languages.length > 0 && (
          <View style={styles.tags}>
            <Text style={styles.sectionTitle}>Languages</Text>
            <View style={styles.topicRow}>
              {languages.map((language) => (
                <View key={language} style={styles.chip}>
                  <Text style={styles.chipLabel}>{language}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {repository.topics.length > 0 && (
          <View style={styles.tags}>
            <Text style={styles.sectionTitle}>Topics</Text>
            <View style={styles.topicRow}>
              {repository.topics.map((topic) => (
                <View key={topic} style={styles.topicChip}>
                  <Text style={styles.topicLabel}>{topic}</Text>
                </View>
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      <SavePopup
        serveId={attribution?.serveId}
        position={attribution?.position}
        sessionId={attribution?.sessionId}
        impressionEventId={attribution?.original?.eventId}
        isVisible={saveVisible}
        onClose={() => setSaveVisible(false)}
        onListMembershipsChanged={handleListMembershipsChanged}
        repoId={repository.id}
        repoName={repository.name}
        repository={repository}
      />
      {shareVisible ? <ShareRepositorySheet
        isVisible
        onClose={() => setShareVisible(false)}
        onShared={() => void queueActivity('share').catch(() => undefined)}
        onGithubOpened={() => void queueActivity('github_open').catch(() => undefined)}
        repositoryDetails={repository}
        repositoryId={repository.id}
      /> : null}
      {summaryVisible ? <ReadmePopup
        isVisible contentKind="summary" onClose={() => setSummaryVisible(false)}
        readmeText={prepareReadmeSummaryDocument({ ...repository, readmeDigest: summaryQuery.digest })}
        readmeSource={readmeSource} mediaMarkdown={matchingMedia ? document?.readmeFull : null}
        mediaMessage={!matchingMedia ? 'Repository updated. Reopen its detail for the current summary.' : !document?.readmeFull && readmeQuery.isError ? 'Could not load README media.' : null}
        title={repository.name}
      /> : null}
      {readmeVisible ? <ReadmePopup
        isVisible onClose={() => setReadmeVisible(false)}
        readmeText={document?.readmeFull ?? null} readmeSource={readmeSource} title={repository.name}
        loading={readmeQuery.isPending}
        errorMessage={readmeQuery.error instanceof Error ? readmeQuery.error.message : undefined}
        onRetry={() => void readmeQuery.refetch()}
      /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: REFERENCE_THEME.canvas },
  header: {
    alignItems: 'center',
    backgroundColor: REFERENCE_THEME.background,
    borderBottomColor: REFERENCE_THEME.separator,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: 74,
    paddingBottom: 12,
    justifyContent: 'space-between',
    gap: 12,
  },
  headerButton: {
    alignItems: 'center',
    backgroundColor: REFERENCE_THEME.controlStrong,
    borderRadius: 24,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  content: { alignSelf: 'center', gap: 16, paddingHorizontal: 0, paddingTop: 18 },
  hero: { gap: 14, paddingVertical: 6 },
  fullName: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-Bold', fontSize: 25, lineHeight: 32 },
  description: { color: REFERENCE_THEME.textPrimary, fontFamily: 'NataSans-Regular', fontSize: 15, lineHeight: 23 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  stat: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  statValue: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 13 },
  statLabel: { color: REFERENCE_THEME.textTertiary, fontFamily: 'NataSans-Regular', fontSize: 12 },
  actionRow: { flexDirection: 'row', justifyContent: 'flex-end', flexShrink: 1, gap: 10 },
  action: {
    alignItems: 'center',
    backgroundColor: REFERENCE_THEME.surfaceElevated,
    borderColor: REFERENCE_THEME.border,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 1,
    flexDirection: 'row',
    gap: 7,
    justifyContent: 'center',
    minHeight: 50,
    paddingHorizontal: 10,
  },
  actionActive: { backgroundColor: REFERENCE_THEME.accent, borderColor: REFERENCE_THEME.accent },
  actionLabel: { flexShrink: 1, color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 13 },
  actionLabelActive: { color: '#07130A' },
  section: {
    backgroundColor: REFERENCE_THEME.surface,
    borderColor: REFERENCE_THEME.border,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 12,
    overflow: 'hidden',
    padding: 18,
  },
  sectionTitle: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 16 },
  summary: { color: REFERENCE_THEME.textPrimary, fontFamily: 'NataSans-Regular', fontSize: 16, lineHeight: 25 },
  sectionBody: { color: REFERENCE_THEME.textSecondary, fontFamily: 'NataSans-Regular', fontSize: 14, lineHeight: 21 },
  chip: { maxWidth: '100%', backgroundColor: 'rgba(48,209,88,0.12)', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  chipLabel: { color: REFERENCE_THEME.accentLight, fontFamily: 'NataSans-SemiBold', fontSize: 13 },
  tags: { gap: 10, paddingVertical: 4 },
  topicRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  topicChip: { maxWidth: '100%', backgroundColor: REFERENCE_THEME.control, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  topicLabel: { color: REFERENCE_THEME.textSecondary, fontFamily: 'NataSans-Regular', fontSize: 12 },
  membershipText: { color: REFERENCE_THEME.textTertiary, fontFamily: 'NataSans-Regular', fontSize: 12 },
  readmeButton: { minHeight: 48, justifyContent: 'center', alignItems: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(48,209,88,0.14)', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11 },
  readmeButtonLabel: { color: REFERENCE_THEME.accentLight, fontFamily: 'NataSans-SemiBold', fontSize: 14 },
  readingActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  primaryButton: {
    alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8,
    backgroundColor: REFERENCE_THEME.accent, borderRadius: 14, minHeight: 50,
    paddingHorizontal: 16, paddingVertical: 10, flexGrow: 1,
  },
  primaryLabel: { color: '#07130A', fontFamily: 'NataSans-Bold', fontSize: 15, flexShrink: 1 },
  githubButton: { alignItems: 'center', justifyContent: 'center', flexGrow: 1, borderColor: REFERENCE_THEME.border, borderRadius: 14, borderWidth: 1, flexDirection: 'row', gap: 8, minHeight: 50, paddingHorizontal: 20 },
  githubButtonLabel: { flexShrink: 1, color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 14 },
  statePage: { flex: 1, backgroundColor: REFERENCE_THEME.canvas },
  stateScreen: { alignItems: 'center', backgroundColor: REFERENCE_THEME.canvas, flexGrow: 1, gap: 14, justifyContent: 'center', paddingHorizontal: 30 },
  stateTitle: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 20, textAlign: 'center' },
  stateBody: { maxWidth: 350, color: REFERENCE_THEME.textSecondary, fontFamily: 'NataSans-Regular', fontSize: 14, lineHeight: 21, textAlign: 'center' },
  stateActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10 },
  retryButton: { minHeight: 48, justifyContent: 'center', backgroundColor: REFERENCE_THEME.accent, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 11 },
  retryLabel: { color: '#07130A', fontFamily: 'NataSans-SemiBold', fontSize: 14 },
  secondaryButton: { minHeight: 48, justifyContent: 'center', borderColor: REFERENCE_THEME.border, borderRadius: 12, borderWidth: 1, paddingHorizontal: 18, paddingVertical: 11 },
  secondaryButtonLabel: { color: REFERENCE_THEME.text, fontFamily: 'NataSans-SemiBold', fontSize: 14 },
  pressed: { opacity: 0.72 },
});
