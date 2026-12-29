"use no memo";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { BookOpen, X } from 'lucide-react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import RenderHtml, {
  defaultSystemFonts,
  type CustomBlockRenderer,
  type CustomTagRendererRecord,
} from '@native-html/render';

import { REFERENCE_THEME } from '@/constants/theme';
import { prepareReadmeForDisplay, README_SUMMARY_PENDING } from '@/utils/readme';
import { openReadmeExternalLink } from '@/utils/readme-external-link';
import {
  renderReadmeMarkdown,
  extractReadmeSummaryImages,
  type ReadmeImageContext,
} from '@/utils/readme-images';
import { extractReadmeVideos } from '@/utils/readme-videos';
import { readmePopupBlocks } from '@/utils/readme-popup-content';
import { ReadmeImagePopup } from './ReadmeImagePopup';
import { ReadmeVideoPopup } from './ReadmeVideoPopup';
import { ReadmeVideo } from './ReadmeVideo';
import { SafeReadmeImage, SafeReadmeImageRenderer } from './SafeReadmeImage';

interface ReadmePopupProps {
  isVisible: boolean;
  onClose: () => void;
  title: string;
  readmeText: string | null;
  mediaMessage?: string | null;
  mediaMarkdown?: string | null;
  mediaImages?: { alt: string; url: string }[];
  mediaVideos?: string[];
  contentKind?: 'readme' | 'summary';
  loading?: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
  readmeSource: ReadmeImageContext;
}

const POPUP_OPEN_DURATION = 140;
const POPUP_CLOSE_DURATION = 160;

const markdownFonts = [
  ...defaultSystemFonts,
  'NataSans-Regular',
  'NataSans-SemiBold',
  'NataSans-Bold',
];

const markdownTagStyles = {
  body: {
    color: REFERENCE_THEME.textPrimary,
    fontFamily: 'NataSans-Regular',
    fontSize: 14,
    lineHeight: 22,
  },
  h1: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 26,
    lineHeight: 34,
    marginTop: 18,
    marginBottom: 12,
  },
  h2: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 21,
    lineHeight: 29,
    marginTop: 18,
    marginBottom: 10,
  },
  h3: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 17,
    lineHeight: 25,
    marginTop: 16,
    marginBottom: 8,
  },
  h4: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 15,
    lineHeight: 23,
    marginTop: 14,
    marginBottom: 7,
  },
  p: {
    marginTop: 0,
    marginBottom: 12,
  },
  a: {
    color: REFERENCE_THEME.accentLight,
    textDecorationLine: 'underline' as const,
  },
  strong: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
  },
  em: {
    fontStyle: 'italic' as const,
  },
  blockquote: {
    marginVertical: 10,
    marginHorizontal: 0,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderLeftWidth: 3,
    borderLeftColor: REFERENCE_THEME.accent,
    backgroundColor: 'rgba(255,255,255,0.035)',
    color: REFERENCE_THEME.textSecondary,
  },
  code: {
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    backgroundColor: 'rgba(255,255,255,0.09)',
    color: '#F0F0F5',
    fontFamily: 'monospace',
    fontSize: 13,
  },
  th: { minWidth: 132, padding: 8, backgroundColor: '#303033', color: REFERENCE_THEME.text },
  td: { minWidth: 132, padding: 8, borderBottomWidth: 1, borderColor: REFERENCE_THEME.separator },
  pre: {
    marginVertical: 10,
    padding: 14,
    borderRadius: 10,
    backgroundColor: '#111114',
    color: '#F0F0F5',
    fontFamily: 'monospace',
    fontSize: 13,
    lineHeight: 20,
  },
  ul: {
    marginTop: 0,
    marginBottom: 12,
    paddingLeft: 8,
  },
  ol: {
    marginTop: 0,
    marginBottom: 12,
    paddingLeft: 8,
  },
  li: {
    marginBottom: 5,
  },
  hr: {
    marginVertical: 18,
    borderColor: REFERENCE_THEME.separator,
  },
  img: {
    marginVertical: 10,
    borderRadius: 8,
  },
} as const;

// Keep the document within the viewport and preserve the renderer’s inline links and styles.
const WideBlock: CustomBlockRenderer = ({ TDefaultRenderer, ...props }) => (
  <ScrollView horizontal nestedScrollEnabled style={{ maxWidth: '100%' }}
    tabIndex={Platform.OS === 'web' ? 0 : undefined}>
    <TDefaultRenderer {...props} />
  </ScrollView>
);

export function ReadmePopup(props: ReadmePopupProps) {
  return props.isVisible ? <VisibleReadmePopup {...props} /> : null;
}

function VisibleReadmePopup({
  isVisible,
  onClose,
  title,
  readmeText,
  contentKind = 'readme',
  mediaMarkdown,
  mediaMessage,
  mediaImages,
  mediaVideos,
  readmeSource,
  loading = false,
  errorMessage = null,
  onRetry,
}: ReadmePopupProps) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const opacity = useMemo(() => new Animated.Value(0), []);
  const closingRef = useRef(false);
  const [discarded, setDiscarded] = useState<string[]>([]);
  const [media, setMedia] = useState<{kind:'video';url:string}|{kind:'image';url:string;alt:string}|null>(null);
  const markdownRenderers = useMemo<CustomTagRendererRecord>(() => ({
    table: WideBlock,
    pre: WideBlock,
    img: (props: React.ComponentProps<typeof SafeReadmeImageRenderer>) => {
      const url = props.tnode.attributes.src;
      const alt = props.tnode.attributes.alt ?? '';
      if (!url) return null;
      return <Pressable accessibilityRole="button" accessibilityLabel={`Enlarge README image: ${alt || 'README image'}`}
        accessibilityHint="Opens a larger image viewer with zoom controls" style={{ alignSelf: 'stretch' }}
        onPress={event => {
          event.stopPropagation();
          setMedia({ kind: 'image', url, alt });
        }}>
        <SafeReadmeImageRenderer {...props} />
      </Pressable>;
    },
  }), []);
  const content = useMemo(() => contentKind === 'summary'
    ? readmeText || README_SUMMARY_PENDING
    : prepareReadmeForDisplay(readmeText), [contentKind, readmeText]);
  const videos = useMemo(() => mediaVideos ?? extractReadmeVideos(mediaMarkdown ?? (contentKind === 'readme' ? readmeText : null), readmeSource),
    [mediaMarkdown, mediaVideos, contentKind, readmeText, readmeSource]);
  const images = useMemo(() => contentKind === 'summary'
    ? mediaImages ?? extractReadmeSummaryImages(mediaMarkdown, readmeSource) : [],
    [contentKind, mediaImages, mediaMarkdown, readmeSource]);
  const markdownHtml = useMemo(
    () => renderReadmeMarkdown(content, readmeSource),
    [content, readmeSource],
  );
  const blocks = useMemo(() => readmePopupBlocks(markdownHtml, videos, contentKind === 'summary',images),
    [markdownHtml, videos, contentKind,images]);
  const virtualized = contentKind === 'readme' && !loading && !errorMessage && blocks.length > 1 && markdownHtml.length >= 12_000;
  const listRef = useRef<FlatList<(typeof blocks)[number]>>(null);
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || loading) return;
    // The modal's default focus target is the backdrop, outside the scroll area.
    const reader = virtualized ? listRef.current?.getScrollableNode() : scrollRef.current;
    reader?.focus();
  }, [loading, virtualized]);

  const cardAnimationStyle = useMemo(() => ({
    opacity,
    transform: [
      {
        translateY: opacity.interpolate({
          inputRange: [0, 1],
          outputRange: [16, 0],
        }),
      },
      {
        scale: opacity.interpolate({
          inputRange: [0, 1],
          outputRange: [0.97, 1],
        }),
      },
    ],
  }), [opacity]);
  useEffect(() => {
    if (!isVisible) return;
    closingRef.current = false;
    if (reduceMotion) {
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, {
      toValue: 1,
      duration: POPUP_OPEN_DURATION,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
    return () => opacity.stopAnimation();
  }, [isVisible, opacity, reduceMotion]);

  const closeAnimated = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    setMedia(null);
    opacity.stopAnimation();

    if (reduceMotion) {
      opacity.setValue(0);
      closingRef.current = false;
      onClose();
      return;
    }

    Animated.timing(opacity, {
      toValue: 0,
      duration: POPUP_CLOSE_DURATION,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      closingRef.current = false;
      if (finished) onClose();
    });
  };

  const compact = height < 700;
  const top = compact ? Math.max(insets.top + 10, 20) : Math.max(74, insets.top + 20);
  const bottom = compact ? Math.max(insets.bottom + 12, 20) : Math.max(52, insets.bottom + 24);
  const cardWidth = Math.min(width - 32, 720);

  const renderBlock = (block: (typeof blocks)[number], index: number) =>
    block.kind === 'video'
      ? <ReadmeVideo key={block.url} url={block.url} onPress={() => setMedia({kind:'video',url:block.url})} />
      : block.kind === 'image' ? discarded.includes(block.url) ? null : <Pressable key={block.url} accessibilityRole="button"
          accessibilityLabel={`Enlarge README image: ${block.alt}`}
          accessibilityHint="Opens a larger image viewer with zoom controls"
          onPress={() => setMedia({kind:'image',url:block.url,alt:block.alt})}>
          <SafeReadmeImage alt={block.alt} url={block.url} maximumWidth={cardWidth - 44}
            onDiscard={() => setDiscarded(previous => [...previous, block.url])} />
        </Pressable>
      : <RenderHtml key={`section-${index}`}
          contentWidth={cardWidth - 44}
          defaultTextProps={{ selectable: true }}
          enableExperimentalMarginCollapsing
          ignoredDomTags={[
            'script',
            'style',
            'iframe',
            'object',
            'embed',
            'form',
            'input',
            'button',
            'link',
            'meta',
            'video',
            'audio',
            'source',
          ]}
          renderers={markdownRenderers}
          renderersProps={{
            a: {
              onPress: (_event, href) => {
                openReadmeExternalLink(href);
              },
            },
          }}
          source={{ html: block.content }}
          systemFonts={markdownFonts}
          tagsStyles={markdownTagStyles}
                    />;

  return (
    <Modal
      animationType="none"
      onRequestClose={closeAnimated}
      presentationStyle="overFullScreen"
      statusBarTranslucent
      transparent
      visible={isVisible}
    >
      <View style={styles.root}>
        <Pressable
          accessible={false}
          focusable={false}
          onPress={closeAnimated}
          style={StyleSheet.absoluteFill}
        >
          <Animated.View style={[styles.overlay, { opacity }]}>
            <BlurView intensity={12} tint="dark" style={StyleSheet.absoluteFill} />
          </Animated.View>
        </Pressable>

        <Animated.View
          accessibilityViewIsModal
          accessibilityElementsHidden={Boolean(media)}
          importantForAccessibility={media ? "no-hide-descendants" : "auto"}
          style={[
            styles.card,
            {
              width: cardWidth,
              top,
              bottom,
            },
            cardAnimationStyle,
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <BookOpen size={14} color={REFERENCE_THEME.accentLight} strokeWidth={2} />
              <Text style={styles.headerText}>{contentKind === 'summary' ? 'README SUMMARY' : 'README'}</Text>
            </View>
            <Pressable cssInterop={false}
              accessibilityLabel={contentKind === 'summary' ? 'Close README summary' : 'Close README'}
              accessibilityRole="button"
              onPress={closeAnimated}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
            >
              <X size={12} color="rgba(235,235,245,0.70)" strokeWidth={2.6} />
            </Pressable>
          </View>

          {virtualized ? (
            <FlatList
              ref={listRef}
              tabIndex={Platform.OS === 'web' ? 0 : undefined}
              data={blocks}
              contentContainerStyle={styles.content}
              showsVerticalScrollIndicator={Platform.OS === 'web'}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={2}
              maxToRenderPerBatch={2}
              windowSize={5}
              ListHeaderComponent={!/<h1\b/i.test(markdownHtml)
                ? <Text accessibilityRole="header" style={styles.repoTitle}>{title}</Text> : null}
              renderItem={({ item, index }) => renderBlock(item, index)}
              keyExtractor={(_, index) => String(index)}
            />
          ) : <ScrollView
            ref={scrollRef}
            tabIndex={Platform.OS === 'web' ? 0 : undefined}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={Platform.OS === 'web'}
          >
            <>
              {(contentKind === 'summary' || !/<h1\b/i.test(markdownHtml)) && (
                <Text accessibilityRole="header" style={styles.repoTitle}>{title}</Text>
              )}
              {loading ? <Text style={styles.repoTitle} accessibilityLiveRegion="polite">Loading README…</Text>
                : errorMessage ? <View>
                  <Text style={styles.repoTitle} accessibilityRole="alert">{errorMessage}</Text>
                  {onRetry ? <Pressable accessibilityRole="button" accessibilityLabel="Retry loading README"
                    onPress={onRetry} style={styles.retryButton}><Text style={styles.headerText}>Retry</Text></Pressable> : null}
                </View> : blocks.map(renderBlock)}
              {mediaMessage ? <View>
                <Text style={{ color: REFERENCE_THEME.textSecondary }}>{mediaMessage}</Text>
                {onRetry ? <Pressable accessibilityRole="button" accessibilityLabel="Retry loading README media" onPress={onRetry} style={styles.retryButton}>
                  <Text style={styles.headerText}>Retry loading images and videos</Text>
                </Pressable> : null}
              </View> : null}
            </>
          </ScrollView>}
        </Animated.View>
        {media?.kind === 'video' && isVisible ? <ReadmeVideoPopup key={media.url} url={media.url} onClose={() => setMedia(null)} /> : null}
        {media?.kind === 'image' && isVisible ? <ReadmeImagePopup key={media.url} url={media.url} alt={media.alt} onClose={() => setMedia(null)} /> : null}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  retryButton: {
    minHeight: 48,
    alignSelf: 'flex-start',
    justifyContent: 'center',
  },
  root: {
    flex: 1,
    alignItems: 'center',
  },
  overlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  card: {
    position: 'absolute',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    backgroundColor: REFERENCE_THEME.surface,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 24 },
    shadowOpacity: 0.6,
    shadowRadius: 60,
    elevation: 24,
  },
  header: {
    paddingTop: 15,
    paddingHorizontal: 18,
    paddingBottom: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: REFERENCE_THEME.separator,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTitle: {
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerText: {
    color: REFERENCE_THEME.accentLight,
    fontFamily: 'NataSans-Bold',
    fontSize: 13,
    lineHeight: 18,
    letterSpacing: 0.3,
  },
  closeButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: REFERENCE_THEME.controlStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    paddingTop: 18,
    paddingHorizontal: 22,
    paddingBottom: 32,
  },
  repoTitle: {
    marginBottom: 14,
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: -0.5,
  },
  pressed: {
    opacity: 0.7,
  },
});
