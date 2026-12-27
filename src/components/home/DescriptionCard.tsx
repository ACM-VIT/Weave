import React from 'react';
import languageColors from 'gh-lang-colors/colors.json';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Layers } from 'lucide-react-native';
import {
  Gesture,
  GestureDetector,
  type GestureType,
} from 'react-native-gesture-handler';

import { REFERENCE_THEME } from '@/constants/theme';
import type { RepositoryDetail } from '@/models/repository';

type DescriptionCardProps = {
  technologies: string[];
  topics: string[];
  breakdown?: RepositoryDetail['languageBreakdown'];
  totalSize?: number | null;
  compact?: boolean;
  availableWidth: number;
};

export const SaveSwipeGestureContext = React.createContext<GestureType | null>(null);
SaveSwipeGestureContext.displayName = 'SaveSwipeGestureContext';

// Reserve the same rail position whether the language observation includes weights or not.
export function stackHeight(compact: boolean) {
  return compact ? 50 : 68;
}

export default function DescriptionCard({
  technologies,
  topics,
  breakdown,
  totalSize,
  compact = false,
  availableWidth,
}: DescriptionCardProps) {
  const gap = compact ? 12 : 16;
  const itemWidth = (availableWidth - gap * 2) / 3;
  const byName = new Map(breakdown?.map(row => [row.name, row]));
  const showTopics = technologies.length === 0;
  const entries = (showTopics ? topics : technologies).map(name => {
    if (showTopics) return { name, color: undefined, percent: null };
    const entry = byName.get(name);
    const percent = entry?.percentage ?? (entry?.size != null && totalSize && totalSize > 0
      ? 100 * entry.size / totalSize : null);
    const color = Object.hasOwn(languageColors, name)
      ? languageColors[name as keyof typeof languageColors]
      : entry?.color;
    return { name, color: color ?? '#8E8E93', percent };
  });
  const measured = entries.filter(language => language.percent != null && language.percent > 0);
  const saveSwipeGesture = React.useContext(SaveSwipeGestureContext);
  const techStackScrollGesture = React.useMemo(() => {
    const gesture = Gesture.Native().shouldCancelWhenOutside(false);
    if (saveSwipeGesture) gesture.blocksExternalGesture(saveSwipeGesture);
    return gesture;
  }, [saveSwipeGesture]);

  return (
    <View style={[styles.card, compact && styles.compact, { minHeight: stackHeight(compact) }]}>
      <View style={styles.headingRow}>
        <Layers size={12} color={REFERENCE_THEME.textSecondary} strokeWidth={2} />
        <Text style={styles.heading}>{showTopics ? 'TOPICS' : 'TECH STACK'}</Text>
      </View>
      {measured.length > 0 && (
        <View style={styles.bar} aria-hidden>
          {measured.map(({ name, color, percent }) => (
            <View key={name} style={{ width: `${percent ?? 0}%`, backgroundColor: color }} />
          ))}
        </View>
      )}
      <GestureDetector gesture={techStackScrollGesture}>
        <ScrollView
          contentContainerStyle={{ gap, alignItems: 'center' }}
          directionalLockEnabled
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
        >
          {entries.map(({ name, color, percent }) => (
            <View key={name} style={[styles.item, !showTopics && { minWidth: itemWidth }]}>
              {color && <View style={[styles.dot, { backgroundColor: color }]} />}
              <Text style={styles.label} numberOfLines={1}
                accessibilityLabel={percent == null ? name : `${name}, ${Number(percent.toFixed(1))}%`}>{showTopics ? `#${name}` : name}</Text>
            </View>
          ))}
        </ScrollView>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, paddingVertical: 5 },
  compact: { gap: 6, paddingVertical: 0 },
  bar: {
    height: 5, borderRadius: 3, flexDirection: 'row', overflow: 'hidden',
    backgroundColor: REFERENCE_THEME.controlStrong,
  },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heading: {
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Bold',
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.6,
  },
  item: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  label: {
    color: REFERENCE_THEME.textStrong,
    fontFamily: 'NataSans-Medium',
    fontSize: 13,
    lineHeight: 18,
  },
});
