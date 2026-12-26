import { useRepositoryReadmeSummary } from '@/hooks/use-repository-readme-summary';
import type { ReadmeDigest } from '@/models/readme-digest';
import React, { useMemo } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { BookOpen, ChevronRight, RefreshCw } from 'lucide-react-native';
import { useReducedMotion } from 'react-native-reanimated';

import { REFERENCE_THEME } from '@/constants/theme';
import { extractReadmePreviewImage } from '@/utils/readme-images';
import {
  prepareReadmePreview,
  readmePreviewLineCount,
} from '@/utils/readme';
import { SafeReadmeImage } from './SafeReadmeImage';

type RepositoryData = {
  id: string;
  name: string;
  description: string;
  readmeSummary: string | null;
  readmeDigest?: ReadmeDigest | null;
  readmeMediaManifest?: { poster: { alt: string; url: string } | null } | null;
  summarySource?: 'generated' | 'description_fallback' | null;
  readmeFull: string | null;
  hasReadme?: boolean;
  fullName: string;
  githubUrl: string;
  readmeSourcePath: string | null;
  readmeDefaultBranch: string | null;
  readmeBaseUrl: string | null;
};

type ReadmeCardProps = {
  repository: RepositoryData;
  availableWidth: number;
  isActive?: boolean;
  onReadFullPress: (digest?: ReadmeDigest | null) => void;
  onOpenReadme?: () => void;
  compact?: boolean;
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);
// Show the delivered card immediately. Skip the optional digest request on quick swipes.
const SUMMARY_DWELL_MS = 450;

export default function ReadmeCard({
  repository,
  availableWidth,
  isActive = true,
  onReadFullPress,
  onOpenReadme,
  compact = false,
}: ReadmeCardProps) {
  const reduceMotion = useReducedMotion();
  const [settledId, setSettledId] = React.useState<string | null>(null);
  if (!isActive && settledId !== null) setSettledId(null);
  React.useEffect(() => {
    if (!isActive) return;
    const timer = setTimeout(() => setSettledId(repository.id), SUMMARY_DWELL_MS);
    return () => clearTimeout(timer);
  }, [isActive, repository.id]);
  const settled = isActive && settledId === repository.id;
  const summaryQuery = useRepositoryReadmeSummary(repository, settled);
  const readMoreScale = useMemo(() => new Animated.Value(1), []);
  const { fontScale } = useWindowDimensions();
  const [previewHeight, setPreviewHeight] = React.useState(0);
  const previewLines = readmePreviewLineCount(previewHeight, compact ? 19 : 22, fontScale);
  const preview = useMemo(
    () => prepareReadmePreview({
      summary: repository.readmeSummary,
      description: repository.description,
      fullReadme: repository.readmeFull,
      digest: summaryQuery.digest,
      summarySource: repository.summarySource,
    }),
    [
      repository.summarySource,
      summaryQuery.digest,
      repository.description,
      repository.readmeFull,
      repository.readmeSummary,
    ],
  );
  const noReadme = repository.hasReadme === false;
  const summaryAvailable = preview.source === 'summary';
  const statusText = noReadme ? 'This project has no README.'
    : summaryQuery.isError ? "Couldn’t load the README summary."
    : summaryQuery.data?.status==='failed' ? 'README summary unavailable.'
    : summaryQuery.data?.status==='pending' || summaryQuery.data?.status==='processing' ? 'Summary in progress.'
      : !settled || summaryQuery.isLoading ? 'Checking for a summary…' : 'README summary unavailable.';
  const previewImage = useMemo(
    () => extractReadmePreviewImage(repository.readmeFull, {
      fullName: repository.fullName,
      githubUrl: repository.githubUrl,
      readmeBaseUrl: repository.readmeBaseUrl,
      readmeDefaultBranch: repository.readmeDefaultBranch,
      readmeSourcePath: repository.readmeSourcePath,
    }) ?? repository.readmeMediaManifest?.poster ?? null,
    [
      repository.fullName,
      repository.githubUrl,
      repository.readmeBaseUrl,
      repository.readmeDefaultBranch,
      repository.readmeFull,
      repository.readmeMediaManifest,
      repository.readmeSourcePath,
    ],
  );
  const showPreviewImage = !compact && availableWidth >= 280 && Boolean(previewImage);
  const showExcerpt = summaryAvailable || showPreviewImage;
  const previewImageWidth = Math.min(112, Math.max(88, availableWidth * 0.3));
  const animateReadMore = (toValue: number, duration: number) => {
    readMoreScale.stopAnimation();
    if (reduceMotion) {
      readMoreScale.setValue(toValue);
      return;
    }
    Animated.timing(readMoreScale, {
      toValue,
      duration,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  };

  return (
    <View style={[styles.card, showExcerpt && styles.expand]}>
      <View style={[styles.header, compact && styles.headerCompact]}>
        <View style={styles.headerLabel}>
          <BookOpen size={12} color={REFERENCE_THEME.accentLight} strokeWidth={2} />
          <Text style={styles.heading} numberOfLines={1}>README SUMMARY</Text>
        </View>
        {!summaryAvailable && summaryQuery.canCheck ? (
          <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel="Check README summary again"
            accessibilityHint="Checks whether a summary is available" onPress={() => void summaryQuery.refetch()}
            style={({ pressed }) => [styles.retry, pressed && styles.pressed]}>
            <RefreshCw size={17} color={REFERENCE_THEME.textStrong} />
          </Pressable>
        ) : null}
      </View>

      <View style={[
        styles.body,
        compact && styles.bodyCompact,
        showExcerpt ? styles.expand : styles.cardUnavailable,
      ]}>
        <View
          onLayout={(event) => setPreviewHeight(event.nativeEvent.layout.height)}
          style={[
            styles.markdownViewport,
            showExcerpt && styles.expand,
          ]}
        >
          <View style={styles.summaryRow}>
            <Text
              ellipsizeMode="tail"
              numberOfLines={summaryAvailable ? previewLines : 3}
              selectable
              style={[
                styles.summaryText,
                compact && styles.summaryTextCompact,
                showPreviewImage && styles.summaryTextWithImage,
              ]}
            >
              {summaryAvailable ? preview.markdown : statusText}
            </Text>
            {showPreviewImage && previewImage ? (
              <SafeReadmeImage
                alt={previewImage.alt}
                compact
                key={previewImage.url}
                loading={isActive ? 'eager' : 'lazy'}
                maximumWidth={previewImageWidth}
                priority={isActive ? 'high' : 'low'}
                url={previewImage.url}
              />
            ) : null}
          </View>
        </View>
        <View style={styles.actions}>
          {summaryAvailable ? <AnimatedPressable
            accessibilityHint="Opens the complete README summary in a scrollable popup"
            accessibilityLabel={`Read more about ${repository.name}`}
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => onReadFullPress(summaryQuery.digest)}
            onPressIn={() => animateReadMore(0.97, 120)}
            onPressOut={() => animateReadMore(1, 220)}
            style={[
              styles.readFull,
              compact && styles.readFullCompact,
              {
                opacity: readMoreScale.interpolate({
                  inputRange: [0.97, 1],
                  outputRange: [0.78, 1],
                }),
                transform: [{ scale: readMoreScale }],
              },
            ]}
          >
            <Text style={[styles.readFullText, compact && styles.readFullTextCompact]}>
              Read more
            </Text>
            <ChevronRight
              size={compact ? 10 : 11}
              color={REFERENCE_THEME.accentLight}
              strokeWidth={2.4}
            />
          </AnimatedPressable> : null}
          {!noReadme && onOpenReadme ? (
            <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel={`Open README for ${repository.name}`}
              accessibilityHint="Opens the original README in a scrollable viewer"
              onPress={onOpenReadme}
              style={({ pressed }) => [styles.readFull, compact && styles.readFullCompact,
                summaryAvailable && styles.original, pressed && styles.pressed]}>
              {summaryAvailable ? <BookOpen size={18} color={REFERENCE_THEME.textStrong} /> : (
                <>
                  <Text style={[styles.readFullText, compact && styles.readFullTextCompact]}>Open README</Text>
                  <ChevronRight size={15} color={REFERENCE_THEME.accentLight} strokeWidth={2.4} />
                </>
              )}
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexShrink: 1,
    minHeight: 0,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.10)',
    backgroundColor: 'rgba(28,28,30,0.78)',
    overflow: 'hidden',
  },
  expand: { flex: 1 },
  cardUnavailable: { paddingTop: 6, paddingBottom: 9 },
  retry: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.62 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  original: { backgroundColor: 'transparent', borderColor: '#48484E', minWidth: 48 },
  header: {
    minHeight: 48, paddingLeft: 16, paddingRight: 4,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  headerCompact: { paddingLeft: 12, paddingRight: 0 },
  headerLabel: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: {
    color: REFERENCE_THEME.accentLight,
    fontFamily: 'NataSans-Bold',
    fontSize: 10.5,
    lineHeight: 15,
    letterSpacing: 0.75,
  },
  body: {
    flexShrink: 1,
    minHeight: 0,
    paddingTop: 3,
    paddingHorizontal: 16,
    paddingBottom: 17,
    gap: 0,
  },
  bodyCompact: {
    paddingTop: 2,
    paddingHorizontal: 12,
    paddingBottom: 9,
    gap: 0,
  },
  markdownViewport: {
    flexShrink: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  summaryText: {
    flexShrink: 1,
    color: REFERENCE_THEME.textStrong,
    fontFamily: 'NataSans-Regular',
    fontSize: 15,
    lineHeight: 22,
  },
  summaryTextCompact: {
    fontSize: 14,
    lineHeight: 19,
  },
  summaryTextWithImage: {
    flex: 1,
    minWidth: 0,
  },
  readFull: {
    alignSelf: 'flex-start',
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(135,228,158,0.22)',
    borderRadius: 999,
    backgroundColor: 'rgba(48,209,88,0.09)',
  },
  readFullCompact: {
    minHeight: 48,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  readFullText: {
    color: REFERENCE_THEME.accentLight,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 14,
    lineHeight: 19,
  },
  readFullTextCompact: {
    fontSize: 13,
    lineHeight: 18,
  },
});
