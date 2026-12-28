import { useEffect } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react-native';

import { REFERENCE_THEME } from '@/constants/theme';
import WeaveSymbol from '@/assets/images/logo/weave-symbol.svg';

type FeedHeaderProps = {
  pageWidth: number;
  discovery?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  statusMessage?: string | null;
  onShowNew?: () => void;
  previous?: () => void;
  next?: () => void;
};

export function FeedHeader({
  pageWidth, discovery = false, onRefresh, refreshing = false, statusMessage, onShowNew, previous, next,
}: FeedHeaderProps) {
  useEffect(() => {
    if (Platform.OS !== 'web' || (!previous && !next)) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.isContentEditable || target.closest('input,textarea,select')) return;
      if (target !== document.body && !target.closest('#home-reader')) return;
      if (document.querySelector('[aria-modal="true"],[role="dialog"]')) return;
      const move = event.key === 'ArrowDown' ? next : event.key === 'ArrowUp' ? previous : null;
      if (move) { event.preventDefault(); if (!event.repeat) move(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [previous, next]);

  const insets = useSafeAreaInsets();
  const compact = pageWidth < 360;
  const outerGutter = pageWidth < 330 ? 10 : 14;
  const logoSize = compact ? 26 : 30;

  return (
    <View pointerEvents="box-none" style={styles.root}>
      <View
        pointerEvents="box-none"
        style={[
          styles.topBar,
          {
            left: outerGutter + insets.left,
            right: outerGutter + insets.right,
            paddingTop: insets.top + 6,
          },
        ]}
      >
        <View style={styles.brandRow}>
          {pageWidth >= 330 && (
            <View style={[styles.logoFrame, { width: logoSize, height: logoSize }]}>
              <WeaveSymbol
                {...(Platform.OS === 'web' ? { 'aria-hidden': true } : { accessible: false })}
                width={logoSize * 0.76}
                height={logoSize * 0.76 * (650 / 740)}
              />
            </View>
          )}
          <Text numberOfLines={1} maxFontSizeMultiplier={1.1} style={[styles.brand, compact && styles.brandCompact]}>
            Wea<Text style={styles.brandAccent}>v</Text>e
          </Text>
        </View>
        {onShowNew ? <Pressable accessibilityRole="button" onPress={onShowNew} style={styles.ready}>
          <Text accessibilityLiveRegion="polite" style={styles.readyText}>↑ New projects</Text>
        </Pressable> : statusMessage?<Text accessibilityLiveRegion="polite" style={styles.sourceLabel}>{statusMessage}</Text>:discovery ? <Text accessibilityLabel="Recently updated repositories. Not personalized recommendations."
          style={styles.sourceLabel}>Recently updated{'\n'}Not personalized</Text> : null}
        {!onShowNew && <View style={styles.controls}>
          {!discovery && !statusMessage && (previous || next) ? (
            <>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous project"
                accessibilityState={{ disabled: !previous }} disabled={!previous} onPress={previous} style={styles.refresh}>
                <ChevronUp size={24} color={previous ? REFERENCE_THEME.text : REFERENCE_THEME.textDisabled} />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next project"
                accessibilityState={{ disabled: !next }} disabled={!next} onPress={next} style={styles.refresh}>
                <ChevronDown size={24} color={next ? REFERENCE_THEME.text : REFERENCE_THEME.textDisabled} />
              </Pressable>
            </>
          ) : null}
          {onRefresh && <Pressable accessibilityRole="button" accessibilityLabel="Refresh recommendations"
            accessibilityState={{ busy: refreshing, disabled: refreshing }}
            disabled={refreshing} onPress={onRefresh} style={styles.refresh}>
            {refreshing ? <ActivityIndicator color={REFERENCE_THEME.accent} /> : <RefreshCw size={21} color={REFERENCE_THEME.text} />}
          </Pressable>}
        </View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    zIndex: 7,
  },
  topBar: {
    paddingBottom: 5,
    backgroundColor: REFERENCE_THEME.background,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#29292E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    position: 'absolute',
    top: 0,
  },
  ready: { flexShrink: 1, paddingHorizontal: 14, minHeight: 48, backgroundColor: REFERENCE_THEME.accent, borderRadius: 24, justifyContent: 'center' },
  readyText: { color: REFERENCE_THEME.background, fontFamily: 'NataSans-SemiBold', textAlign: 'center' },
  refresh: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  controls: { flexDirection: 'row', alignItems: 'center' },
  brandRow: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  logoFrame: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: {
    flexShrink: 1,
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-Bold',
    fontSize: 28,
    lineHeight: 34,
    letterSpacing: -0.4,
  },
  brandCompact: {
    fontSize: 26,
    lineHeight: 32,
  },
  sourceLabel: {
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Regular',
    fontSize: 11,
    lineHeight: 15,
    flexShrink: 1,
    textAlign: 'right',
  },
  brandAccent: {
    color: '#63E08A',
  },
});
