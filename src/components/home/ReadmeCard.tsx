import { selectReadmePoster, type ReadmeMediaManifest } from '../../../backend/contracts/readmeMedia.v2';
import { ExcerptImage } from './ExcerptImage';
import { useRepositoryReadmeSummary } from '@/hooks/use-repository-readme-summary';
import type { ReadmeDigest } from '@/models/readme-digest';
import React, { useMemo } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { BookOpen, ChevronRight, Maximize2, RefreshCw } from 'lucide-react-native';

import { REFERENCE_THEME } from '@/constants/theme';
import {
  prepareReadmePreview,
  readmePreviewLineCount,
} from '@/utils/readme';

type RepositoryData = {
  id: string;
  name: string;
  description: string;
  readmeSummary: string | null;
  readmeDigest?: ReadmeDigest | null;
  summarySource?: 'generated' | 'description_fallback' | null;
  readmeFull: string | null;
  contentVersion?: number | null;
  contentHash?: string | null;
  readmeMediaManifest?: ReadmeMediaManifest | null;
  hasReadme?: boolean;
};

type ReadmeCardProps = {
  repository: RepositoryData;
  availableWidth: number;
  fontScale?: number;
  isActive?: boolean;
  prepareReadme?: boolean;
  onReadFullPress: (digest?: ReadmeDigest | null) => void;
  onOpenReadme?: () => void;
  compact?: boolean;
};

const ACTION_HEIGHT = 48;

export default function ReadmeCard({
  repository,
  availableWidth,
  fontScale = 1,
  prepareReadme = false,
  isActive = true,
  onReadFullPress,
  onOpenReadme,
  compact = false,
}: ReadmeCardProps) {
  const summaryQuery = useRepositoryReadmeSummary(repository, isActive, prepareReadme);
  const [slotHeight, setSlotHeight] = React.useState(0);
  const preview = useMemo(
    () => summaryQuery.digest
      ? { source: 'summary', markdown: summaryQuery.digest.overview }
      : prepareReadmePreview({
        summary: repository.readmeSummary,
        description: repository.description,
        fullReadme: repository.readmeFull,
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
  const excerpt = !summaryAvailable && !noReadme && repository.contentVersion != null
    && summaryQuery.data?.content_version === repository.contentVersion ? summaryQuery.data.excerpt : null;
  const hasText = summaryAvailable || !!excerpt;
  const statusText = noReadme ? 'This project has no README.'
    : summaryQuery.isError ? "Couldn’t load the README summary."
    : summaryQuery.data?.status === 'failed' ? 'README summary unavailable.'
    : summaryQuery.data?.status === 'processing' ? 'Summary in progress.'
    : summaryQuery.data?.status === 'pending' ? 'Summary queued. Open the README to read it now.'
      : !isActive || summaryQuery.isLoading ? 'Checking for a summary…' : 'README summary unavailable.';
  const roomy = !compact && slotHeight >= 320;
  const reader = summaryAvailable && !compact && !noReadme;
  const lineHeight = compact ? 21 : roomy ? 27 : 24;
  const padding = compact ? 12 : roomy ? 18 : 16;
  const contentWidth = availableWidth - 2 * (padding + 1);
  const shortHeading = contentWidth < 54 + 120 * fontScale;
  const showLink = !noReadme && !!onOpenReadme;
  const paddingBottom = !showLink ? 16 : reader ? 0 : 4;
  const textSpace = slotHeight - 2 - paddingBottom - ACTION_HEIGHT * (showLink ? 2 : 1);
  // Center short summaries in a steady reading area. Longer ones can use the entire slot.
  const minHeight = reader ? Math.min(328, Math.max(0, slotHeight - 20)) : 0;
  // Let the two control rows give back their extra space before clipping any text.
  const expandRows = reader && showLink;
  const manifest = repository.readmeMediaManifest;
  const digest = summaryQuery.digest;
  const poster = useMemo(() => {
    if (noReadme || (!isActive && !prepareReadme)) return null;
    const version = digest?.content_version ?? repository.contentVersion;
    if (manifest?.readme_available && manifest.content_version === version
      && (!digest || manifest.content_hash === digest.content_hash)
      && manifest.content_version === repository.contentVersion
      && manifest.content_hash === repository.contentHash) return selectReadmePoster(manifest);
    const data = summaryQuery.data;
    // A refreshed digest can be newer than the retained feed row.
    return data?.poster && data.content_version === version
      && (!digest || data.summary?.content_hash === digest.content_hash)
      ? selectReadmePoster({ poster: data.poster, images: [] }) : null;
  }, [isActive, prepareReadme, manifest, repository.contentVersion, repository.contentHash, noReadme, digest, summaryQuery.data]);
  // Reserve two lines on short phones and keep the original README action visible.
  const imageHeight = poster ? Math.min(136, Math.floor((textSpace - 8) * 0.56),
    Math.floor(textSpace - 8 - 2 * lineHeight * Math.max(1, fontScale))) : 0;
  const showImage = poster && imageHeight >= 56;
  const [loadedPoster, setLoadedPoster] = React.useState<string>();
  const previewLines = readmePreviewLineCount(textSpace - (showImage && loadedPoster === poster.url ? imageHeight + 8 : 0), lineHeight, fontScale);

  return (
    <View style={styles.slot} onLayout={event => setSlotHeight(event.nativeEvent.layout.height)}>
      <View style={[styles.card, { minHeight, paddingHorizontal: padding, paddingBottom }]}>
        <View style={[styles.header, expandRows && styles.spaciousRow]}>
          <View style={styles.headerLabel}>
            <BookOpen size={12} color={REFERENCE_THEME.accentLight} strokeWidth={2} />
            <Text accessibilityLabel={excerpt ? 'README excerpt' : 'README summary'} style={styles.heading} numberOfLines={1}>
              {excerpt ? (shortHeading ? 'EXCERPT' : 'README EXCERPT') : (shortHeading ? 'SUMMARY' : 'README SUMMARY')}
            </Text>
          </View>
          {summaryAvailable ? (
            <Pressable cssInterop={false}
              accessibilityHint="Opens the full summary"
              accessibilityLabel={`Read more about ${repository.name}`}
              accessibilityRole="button"
              onPress={() => onReadFullPress(summaryQuery.digest)}
              style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}
            >
              <Maximize2 size={16} color={REFERENCE_THEME.textStrong} />
            </Pressable>
          ) : summaryQuery.canCheck ? (
            <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel="Check README summary again"
              accessibilityHint="Checks whether a summary is available" onPress={() => void summaryQuery.refetch()}
              style={({ pressed }) => [styles.headerAction, pressed && styles.pressed]}>
              <RefreshCw size={17} color={REFERENCE_THEME.textStrong} />
            </Pressable>
          ) : null}
        </View>

        {showImage && <ExcerptImage key={poster.url} poster={poster} height={imageHeight} onReady={setLoadedPoster} />}
        <Text
          ellipsizeMode="tail"
          numberOfLines={hasText ? previewLines : Math.min(3, previewLines)}
          selectable
          style={[
            styles.summaryText, reader && (roomy ? styles.largeText : styles.readerText), !hasText && styles.secondary,
            { lineHeight },
            expandRows && { flexShrink: 0, maxHeight: Math.max(0, textSpace) },
          ]}
        >
          {summaryAvailable ? preview.markdown : excerpt ?? statusText}
        </Text>
        {!noReadme && onOpenReadme && (
          <Pressable cssInterop={false}
            accessibilityRole="button"
            accessibilityLabel={`Open README for ${repository.name}`}
            accessibilityHint="Opens the original README in a scrollable viewer"
            onPress={onOpenReadme}
            style={({ pressed }) => [styles.link, expandRows && styles.spaciousRow, pressed && styles.pressed]}
          >
            <Text style={styles.linkText}>Open README</Text>
            <ChevronRight size={14} color={REFERENCE_THEME.accentLight} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { flex: 1, minHeight: 0, justifyContent: 'center' },
  card: {
    flexShrink: 1,
    backgroundColor: REFERENCE_THEME.surface,
    borderColor: REFERENCE_THEME.border,
    borderWidth: 1,
    borderRadius: 18,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  readerText: { fontSize: 16 },
  largeText: { fontSize: 18 },
  headerAction: { minWidth: 48, minHeight: ACTION_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.62 },
  header: {
    minHeight: ACTION_HEIGHT, marginRight: -10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  spaciousRow: { height: ACTION_HEIGHT + 12, flexShrink: 1 },
  headerLabel: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: {
    color: REFERENCE_THEME.accentLight,
    fontFamily: 'NataSans-Bold',
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.6,
  },
  summaryText: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Regular',
    fontSize: 15, flexShrink: 1,
  },
  link: {
    minHeight: ACTION_HEIGHT, minWidth: 48, alignSelf: 'flex-start',
    flexDirection: 'row', alignItems: 'center', gap: 4,
  },
  linkText: {
    color: REFERENCE_THEME.accentLight,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 13,
    lineHeight: 18,
  },
  secondary: { color: REFERENCE_THEME.textStrong },
});
