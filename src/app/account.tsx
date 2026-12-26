import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowLeft, ChevronRight } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { appeal, blockedPeople, changeBlock, decisions, reasons, type Decision } from '@/api/safety';
import { ActionSheet } from '@/components/action-sheet';
import { REFERENCE_THEME as theme } from '@/constants/theme';
import { useAuth } from '@/store/AuthContext';

function Row({ label, onPress, trailing }: { label: string; onPress: () => void; trailing?: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <Text style={styles.name}>{label}</Text>
      {trailing ? <Text style={styles.action}>{trailing}</Text> : <ChevronRight size={20} color={theme.textSecondary} />}
    </Pressable>
  );
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{label}</Text>
      {children}
    </View>
  );
}

type Choice = { type: 'unblock'; id: string; name: string } | { type: 'appeal'; decision: Decision };

function DecisionSheet({ viewer, choice, onClose }: { viewer: string; choice: Choice; onClose: () => void }) {
  const [explanation, setExplanation] = useState('');
  const client = useQueryClient();
  const submit = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (choice.type === 'unblock') return changeBlock(client, viewer, choice.id, false);
      await appeal(viewer, choice.decision.report_id, explanation.trim());
      void client.invalidateQueries({ queryKey: ['safety-decisions', viewer] });
    },
  });
  const disabled = submit.isPending || (choice.type === 'appeal' && !explanation.trim());
  return (
    <ActionSheet title={choice.type === 'unblock' ? `Unblock @${choice.name}?` : 'Appeal decision'}
      busy={submit.isPending} onClose={onClose}>
      {choice.type === 'unblock'
        ? <Text style={styles.body}>You may see each other again. Your previous follows won’t be restored.</Text>
        : <>
          <Text style={styles.body}>Explain what the reviewer should know about your {choice.decision.kind}. Leave out private contact details.</Text>
          <TextInput multiline accessibilityLabel="Appeal explanation" placeholder="Add context" maxLength={1000}
            placeholderTextColor={theme.textSecondary} style={styles.input} value={explanation}
            editable={!submit.isPending} onChangeText={setExplanation} />
        </>}
      {submit.isError && <Text accessibilityRole="alert" style={styles.error}>{submit.error.message}</Text>}
      <Pressable accessibilityRole="button" onPress={() => submit.mutate(undefined, { onSuccess: onClose })}
        disabled={disabled} style={[styles.button, disabled && styles.pressed]}>
        {submit.isPending ? <ActivityIndicator color="#07130A" /> :
          <Text style={styles.buttonText}>{choice.type === 'unblock' ? 'Confirm unblock' : 'Send appeal'}</Text>}
      </Pressable>
    </ActionSheet>
  );
}

function AccountSettings({ viewer }: { viewer: string }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const blocks = useInfiniteQuery({
    queryKey: ['safety-blocks', viewer],
    queryFn: ({ signal, pageParam }) => blockedPeople(viewer, pageParam, signal),
    initialPageParam: null as string | null, getNextPageParam: page => page.next,
  });
  const review = useQuery({
    queryKey: ['safety-decisions', viewer], queryFn: ({ signal }) => decisions(viewer, signal),
  });
  const people = blocks.data?.pages.flatMap(page => page.items) ?? [];
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Back to profile" style={styles.back}
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/profile')}>
          <ArrowLeft color={theme.text} size={23} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>Account and safety</Text>
      </View>
      <ScrollView contentContainerStyle={styles.content}>
        <Section label="Blocked accounts">
          {people.map(person => (
            <Row key={person.user_id} label={'@' + person.username} trailing="Unblock"
              onPress={() => setChoice({ type: 'unblock', id: person.user_id, name: person.username })} />
          ))}
          {blocks.isError ? <Row label="Couldn’t load blocked accounts" trailing="Retry" onPress={() => void blocks.refetch()} />
            : blocks.isFetching ? <ActivityIndicator color={theme.accent} />
            : blocks.hasNextPage ? <Row label="Show more" onPress={() => void blocks.fetchNextPage()} />
            : !people.length ? <Text style={styles.body}>You haven’t blocked anyone. You can block an account from its profile or a comment.</Text> : null}
        </Section>
        <Section label="Account status">
          {review.isError ? <Row label="Couldn’t load account status" trailing="Retry" onPress={() => void review.refetch()} />
            : !review.data ? <ActivityIndicator color={theme.accent} />
            : !review.data.items.length ? <Text style={styles.body}>No active community restrictions.</Text> : (
              <>
                <Text style={styles.body}>Your profile and public posts are hidden. You can’t comment or follow accounts while restricted.</Text>
                {review.data.items.map(item => {
                  const label = [item.kind === 'board' ? 'List' : item.kind, reasons[item.reason], new Date(item.reviewed_at).toLocaleDateString()].join(' · ');
                  return item.appeal === 'available'
                    ? <Row key={item.report_id} label={label} trailing="Appeal" onPress={() => setChoice({ type: 'appeal', decision: item })} />
                    : <Text key={item.report_id} style={styles.body}>{label} · {item.appeal === 'pending' ? 'Appeal under review' : 'Restriction upheld'}</Text>;
                })}
              </>
            )}
        </Section>
        <Section label="Account and privacy">
          <Row label="Privacy policy" onPress={() => router.push('/privacy')} />
          <Row label="Terms of use" onPress={() => router.push('/terms')} />
          <Row label="Delete account" onPress={() => router.push('/delete-account')} />
        </Section>
      </ScrollView>
      {choice && <DecisionSheet viewer={viewer} choice={choice} onClose={() => setChoice(null)} />}
    </SafeAreaView>
  );
}

export default function AccountRoute() {
  const { user } = useAuth();
  return user ? <AccountSettings key={user.user_id} viewer={user.user_id} /> : null;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.canvas },
  header: { padding: 12, flexDirection: 'row', gap: 8, alignItems: 'center', alignSelf: 'center', maxWidth: 680, width: '100%' },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flexShrink: 1, fontFamily: 'NataSans-Bold', fontSize: 22, color: theme.text },
  content: { width: '100%', maxWidth: 680, alignSelf: 'center', padding: 16, gap: 16, paddingBottom: 40 },
  section: { padding: 18, gap: 10, borderRadius: 20, backgroundColor: theme.surface },
  sectionTitle: { color: theme.text, fontFamily: 'NataSans-Bold', fontSize: 18 },
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, color: theme.text, fontFamily: 'NataSans-Medium', fontSize: 15 },
  action: { color: theme.accentLight, fontFamily: 'NataSans-SemiBold', fontSize: 15 },
  body: { color: theme.textPrimary, fontFamily: 'NataSans-Regular', fontSize: 15, lineHeight: 22 },
  input: { minHeight: 96, maxHeight: 168, padding: 12, color: theme.text, backgroundColor: theme.canvas, borderRadius: 12, fontFamily: 'NataSans-Regular', fontSize: 16, textAlignVertical: 'top' },
  error: { color: '#FF918C' },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.accent, borderRadius: 14 },
  buttonText: { fontFamily: 'NataSans-Bold', fontSize: 16, color: '#07130A' },
  pressed: { opacity: 0.58 },
});
