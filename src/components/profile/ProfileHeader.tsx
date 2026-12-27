import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { LogOut, ShieldCheck, SquarePen } from 'lucide-react-native';

export type ProfileHeaderStat = { value: string; label: string; onPress: () => void };
type Props = {
  username: string;
  name: string;
  job: string;
  avatarUrl?: string | null;
  isTablet: boolean;
  isCompact: boolean;
  stats: ProfileHeaderStat[];
  onEdit: () => void;
  onChangePhoto?: () => void;
  onLogout: () => void;
  onSafety?: () => void;
  onGitHubPreferences?: () => void;
  githubPreferencesVisible?: boolean;
  githubIcon?: React.ReactNode;
};

function ProfileAvatar({ uri, letter, size, label, textSize }: { uri: string; letter: string; size: number; label: string; textSize: number }) {
  const [failed, setFailed] = useState(false);
  return <View style={[styles.avatar, { width: size, height: size }]}>
    {uri && !failed ? <Image accessibilityLabel={label} source={{ uri }} resizeMode="cover"
      onError={() => setFailed(true)} style={{ width: size, height: size, borderRadius: size / 2 }} />
      : <Text accessibilityLabel={label} className="font-nataBold" style={{ color: '#fff', fontSize: textSize }}>{letter}</Text>}
  </View>;
}

export function ProfileHeader({ username, name, job, avatarUrl, isTablet, isCompact, stats, onEdit, onLogout, onSafety, onChangePhoto, onGitHubPreferences, githubPreferencesVisible, githubIcon }: Props) {
  const avatarLetter = username.trim().charAt(0).toUpperCase() || name.trim().charAt(0).toUpperCase() || '?';
  const avatarSize = isTablet ? 80 : isCompact ? 56 : 64;
  const avatarUri = typeof avatarUrl === 'string' ? avatarUrl.trim() : '';
  const avatar = <ProfileAvatar key={avatarUri} uri={avatarUri} letter={avatarLetter} size={avatarSize}
    textSize={isTablet ? 32 : 26} label={`${name || username || 'Your'} profile photo`} />;
  const identity = (
    <View style={[styles.identity, isTablet && styles.inlineIdentity]}>
      {name ? <Text selectable className="font-nataBold" style={styles.name}>{name}</Text> : null}
      {username ? <Text selectable className="font-nata" style={styles.username}>@{username}</Text> : null}
    </View>
  );
  return (
    <View style={styles.header}>
      <View style={styles.topRow}>
        {onChangePhoto ? <Pressable accessibilityRole="button" accessibilityLabel="Change profile photo"
          onPress={onChangePhoto} style={{ flexShrink: 0, minWidth: 48, minHeight: 48 }}>{avatar}</Pressable> : avatar}
        {isTablet ? identity : null}
        <View style={styles.actions}>
            {onGitHubPreferences ? <Pressable accessibilityRole="button" accessibilityLabel="GitHub activity preferences"
              accessibilityHint="Opens GitHub activity and account settings" accessibilityState={{ expanded: githubPreferencesVisible }}
              onPress={onGitHubPreferences} style={styles.action}>
              <View aria-hidden style={styles.githubSquare}>{githubIcon}</View>
            </Pressable> : null}
            {onSafety && <Pressable accessibilityRole="button" accessibilityLabel="Account and safety" onPress={onSafety} style={styles.action}>
              <ShieldCheck size={23} color="#ECECF0" />
            </Pressable>}
            <Pressable accessibilityRole="button" accessibilityLabel="Log out" onPress={onLogout} style={styles.action}>
              <LogOut size={22} strokeWidth={1.9} color="#97969C" />
            </Pressable>
        </View>
      </View>
      {!isTablet ? identity : null}
      {job ? <Text numberOfLines={4} className="font-nata" style={styles.bio}>{job}</Text> : null}
      <View style={styles.stats}>
        {stats.map(stat => (
          <Pressable cssInterop={false} key={stat.label} accessibilityRole="button" accessibilityLabel={`${stat.value} ${stat.label}`} onPress={stat.onPress}
            style={({ pressed }) => [styles.stat, isCompact && styles.pairedStat, { backgroundColor: pressed ? '#171717' : 'transparent' }]}>
            <Text className="font-nataBold" style={styles.statValue}>{stat.value}</Text>
            <Text className="font-nata" style={styles.statLabel}>{stat.label}</Text>
          </Pressable>
        ))}
      </View>
      <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel="Edit profile" onPress={onEdit}
        style={({ pressed }) => [styles.edit, pressed && { opacity: 0.75 }]}>
        <SquarePen size={22} strokeWidth={1.9} color="#F7F7F8" />
        <Text className="font-nataSemiBold" style={styles.editLabel}>Edit Profile</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { width: '100%', gap: 14 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  avatar: { flexShrink: 0, borderRadius: 999, backgroundColor: '#9B4FE4', alignItems: 'center', justifyContent: 'center' },
  action: { width: 48, height: 48, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  githubSquare: { width: 36, height: 36, borderRadius: 10, borderWidth: 1, borderColor: '#2F2F32', backgroundColor: '#63E08A18', alignItems: 'center', justifyContent: 'center' },
  edit: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, borderWidth: 1,
    borderColor: '#2F2F32', backgroundColor: '#1D1D1F', flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' },
  editLabel: { color: '#F7F7F8', fontSize: 15, lineHeight: 22, flexShrink: 1 },
  identity: { minWidth: 0, gap: 3 },
  inlineIdentity: { flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  username: { color: '#B0B0B8', fontSize: 16, lineHeight: 22, flexShrink: 1 },
  name: { color: '#F7F7F8', fontSize: 23, lineHeight: 30 },
  bio: { color: '#B0B0B8', fontSize: 14, lineHeight: 21 },
  stats: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', backgroundColor: '#131315', borderRadius: 16 },
  pairedStat: { minWidth: '48%' },
  stat: { flex: 1, minWidth: 0, minHeight: 70, paddingVertical: 10, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'flex-start', gap: 4, borderRadius: 10 },
  statValue: { maxWidth: '100%', textAlign: 'center', color: '#fff', fontSize: 20, lineHeight: 26, fontVariant: ['tabular-nums'] },
  statLabel: { maxWidth: '100%', color: '#ACACB5', fontSize: 12, lineHeight: 18, textAlign: 'center' },
});
