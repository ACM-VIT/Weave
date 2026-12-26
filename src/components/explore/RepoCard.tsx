import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { FolderGit2, GitFork, Star } from 'lucide-react-native';

import { APP_THEME, REFERENCE_THEME } from '@/constants/theme';
import type { RepositoryDetail } from '@/models/repository';
import { getAvatarColor } from '@/utils/avatar-color';
import { formatCompactCount } from '@/utils/format-count';
import { README_SUMMARY_PENDING } from '@/utils/readme';

interface RepoCardProps {
  repo: RepositoryDetail;
  onPress?: () => void;
  showMetrics?: boolean;
  variant?: 'default' | 'profile';
  compact?: boolean;
}

function StarIcon() {
  return <Star size={13} color={REFERENCE_THEME.star} fill={REFERENCE_THEME.star} />;
}

function ForkIcon() {
  return <GitFork size={13} color={REFERENCE_THEME.textStrong} />;
}

export default function RepoCard({
  repo,
  onPress,
  showMetrics = true,
  variant = 'default',
  compact = false,
}: RepoCardProps): React.JSX.Element {
  const cardSummary = repo.readmeSummary || repo.description || README_SUMMARY_PENDING;
  if (variant === 'profile') {
    return (
      <Pressable cssInterop={false}
        accessibilityHint="Opens this repository"
        accessibilityLabel={`Open ${repo.name} by ${repo.owner}`}
        accessibilityRole="link"
        onPress={onPress}
        style={({ pressed }) => [
          styles.profileCard,
          compact && styles.profileCardCompact,
          pressed && styles.profileCardPressed,
        ]}
      >
        <View style={styles.profileCardHeader}>
          <View style={[styles.repositoryIcon, compact && styles.repositoryIconCompact]}>
            <FolderGit2
              color={APP_THEME.primary}
              size={compact ? 18 : 21}
              strokeWidth={1.8}
            />
          </View>
          <View style={styles.profileCardCopy}>
            <Text
              numberOfLines={1}
              style={[styles.profileCardName, compact && styles.profileCardNameCompact]}
            >
              {repo.name}
            </Text>
            {cardSummary ? (
              <Text
                numberOfLines={compact ? 2 : 3}
                style={[
                  styles.profileCardDescription,
                  compact && styles.profileCardDescriptionCompact,
                ]}
              >
                {cardSummary}
              </Text>
            ) : null}
          </View>
        </View>

        <View style={styles.profileCardFooter}>
          <Text numberOfLines={1} style={styles.profileCardAuthor}>
            {repo.owner}
          </Text>
          {showMetrics ? (
            <View style={styles.profileCardMetrics}>
              <View style={styles.profileCardMetric}>
                <StarIcon />
                <Text style={styles.profileCardMetricText}>{formatCompactCount(repo.stats.stars)}</Text>
              </View>
              <View style={styles.profileCardMetric}>
                <ForkIcon />
                <Text style={styles.profileCardMetricText}>{formatCompactCount(repo.stats.forks)}</Text>
              </View>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable cssInterop={false}
      accessibilityHint="Opens this repository"
      accessibilityLabel={`Open ${repo.name} by ${repo.owner}`}
      accessibilityRole="link"
      onPress={onPress}
      style={({pressed}) => ({
        opacity: pressed ? 0.75 : 1,
        borderRadius: 16,
        backgroundColor: '#1C1C1E',
        padding: 14,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 }}>
        <View style={{ backgroundColor: getAvatarColor(repo.owner), width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#FFFFFF', fontFamily: 'NataSans-Bold', fontSize: 11 }} maxFontSizeMultiplier={1.2}>
            {repo.owner.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <Text numberOfLines={1} style={{ flex: 1, color: '#BBBCC5', fontFamily: 'NataSans-Medium', fontSize: 13 }}>
          {repo.owner}
        </Text>
      </View>
      <Text style={{ color: '#FFFFFF', fontFamily: 'NataSans-SemiBold', fontSize: 17, lineHeight: 23 }}>
        {repo.name}
      </Text>
      <Text numberOfLines={4} style={{ color: '#C0C0C9', fontFamily: 'NataSans-Regular', fontSize: 13, lineHeight: 19, marginTop: 6 }}>
        {cardSummary}
      </Text>
      {showMetrics ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 12 }}>
          <View style={styles.stat}>
            <StarIcon />
            <Text style={styles.statText}>{formatCompactCount(repo.stats.stars)}</Text>
          </View>
          <View style={styles.stat}>
            <ForkIcon />
            <Text style={styles.statText}>{formatCompactCount(repo.stats.forks)}</Text>
          </View>
          {repo.primaryLanguage ? <Text numberOfLines={1} style={[styles.statText, { flexShrink: 1 }]}>{repo.primaryLanguage}</Text> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  statText: { fontFamily: 'NataSans-Medium', fontSize: 12, color: '#C5C5CE' },
  profileCard: {
    width: '100%',
    height: 136,
    overflow: 'hidden',
    borderRadius: 17,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 13,
    justifyContent: 'space-between',
    backgroundColor: REFERENCE_THEME.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: REFERENCE_THEME.separator,
  },
  profileCardCompact: {
    height: 122,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  profileCardPressed: {
    opacity: 0.76,
    transform: [{ scale: 0.992 }],
  },
  profileCardHeader: {
    minHeight: 0,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
  },
  repositoryIcon: {
    width: 42,
    height: 42,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderCurve: 'continuous',
    backgroundColor: '#29292C',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: REFERENCE_THEME.border,
  },
  repositoryIconCompact: {
    width: 38,
    height: 38,
    borderRadius: 11,
  },
  profileCardCopy: {
    minWidth: 0,
    flex: 1,
    paddingRight: 30,
  },
  profileCardName: {
    color: REFERENCE_THEME.text,
    fontFamily: 'NataSans-SemiBold',
    fontSize: 15,
    lineHeight: 20,
    letterSpacing: -0.1,
  },
  profileCardNameCompact: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  profileCardDescription: {
    marginTop: 4,
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Regular',
    fontSize: 11.5,
    lineHeight: 16,
  },
  profileCardDescriptionCompact: {
    fontSize: 10.5,
    lineHeight: 14,
  },
  profileCardFooter: {
    minHeight: 20,
    marginTop: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  profileCardAuthor: {
    minWidth: 0,
    flex: 1,
    color: REFERENCE_THEME.textSecondary,
    fontFamily: 'NataSans-Medium',
    fontSize: 11.5,
    lineHeight: 16,
  },
  profileCardMetrics: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  profileCardMetric: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  profileCardMetricText: {
    color: REFERENCE_THEME.textTertiary,
    fontFamily: 'NataSans-Medium',
    fontSize: 10.5,
    lineHeight: 14,
  },
});
