import { router, useFocusEffect } from 'expo-router';
import { ArrowLeft, CheckCircle2, CircleUserRound, LockKeyhole, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { accessTokenOwner, hasRecentSignIn } from '@/api/access-token-owner';
import { authSessionLifecycle } from '@/api/session-lifecycle';
import PrimaryButton from '@/components/Auth/PrimaryButton';
import { ActionSheet } from '@/components/action-sheet';
import { REFERENCE_THEME as theme } from '@/constants/theme';
import { requestAccountDeletion, type DeletionReceipt } from '@/services/accountDeletion';
import { useAuth } from '@/store/AuthContext';
import { beginDeletionReview, takeDeletionReview } from '@/utils/auth-routing';
import { getStorageItemStrict } from '@/utils/storage';

function Review({ onAccepted }: { onAccepted: (receipt: DeletionReceipt) => void }) {
  const { user, isLoading, signOut } = useAuth();
  const owner = user?.user_id;
  const generation = authSessionLifecycle.currentGeneration();
  const [recent, setRecent] = useState<boolean>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  useEffect(() => {
    if (!owner) return;
    let active = true;
    void getStorageItemStrict('access_token').then(token => {
      if (active) setRecent(Boolean(token && accessTokenOwner(token) === owner && hasRecentSignIn(token)));
    }).catch(() => { if (active) setRecent(false); });
    return () => { active = false; };
  }, [owner]);

  async function identify() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      if (owner) await signOut();
      beginDeletionReview();
      router.replace('/(auth)/login');
    } catch {
      setError('Couldn’t start sign-in. Please try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function submit() {
    if (!owner || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestAccountDeletion(owner, generation);
      if (!result) return;
      if (result === 'reauthenticate') {
        setConfirm(false);
        setRecent(false);
      } else {
        onAccepted(result);
      }
    } catch {
      setError('We couldn’t confirm your request. Check your connection and try again.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const pending = isLoading || (owner && recent === undefined);
  return (
    <>
      <Text accessibilityRole="header" style={styles.title}>Delete account</Text>
      <Text style={styles.intro}>
        {owner ? `You’re signed in as @${user.username}. ` : ''}Deletion is permanent. Your GitHub and Google accounts stay intact.
      </Text>
      {pending ? <ActivityIndicator accessibilityLabel="Checking sign-in" color={theme.accent} /> : !recent && (
        <>
          <Text style={styles.body}>
            {owner ? 'For your security, sign in again.' : 'Sign in to verify your Weave account.'} You’ll return here for a final confirmation.
          </Text>
          <PrimaryButton disabled={busy} label={owner ? 'Sign in again' : 'Sign in to continue'} onPress={identify} />
        </>
      )}
      {!!error && !confirm && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <View style={styles.panel}>
        <View style={styles.row}>
          <CircleUserRound color={theme.textPrimary} size={22} />
          <View style={styles.detail}>
            <Text style={styles.label}>You’ll be signed out everywhere</Text>
            <Text style={styles.body}>Your profile disappears when we accept the request.</Text>
          </View>
        </View>
        <View style={styles.row}>
          <Trash2 color={theme.textPrimary} size={22} />
          <View style={styles.detail}>
            <Text style={styles.label}>Your data will be removed</Text>
            <Text style={styles.body}>This includes your photos, Lists, comments, activity and recommendations.</Text>
          </View>
        </View>
        <View style={styles.row}>
          <LockKeyhole color={theme.textPrimary} size={22} />
          <View style={styles.detail}>
            <Text style={styles.label}>What stays</Text>
            <Text style={styles.body}>We keep a deletion record to prevent recovery. Reports can remain without your name. Protected model records may need review first.</Text>
          </View>
        </View>
      </View>
      {owner && recent && !pending && (
        <PrimaryButton label="Review deletion" disabled={busy} style={styles.danger}
          onPress={() => { setError(''); setConfirm(true); }} />
      )}
      {confirm && owner && (
        <ActionSheet title={`Delete @${user.username}?`} busy={busy} onClose={() => setConfirm(false)}>
          <Text style={styles.body}>Your account and its data will be deleted. You can’t undo this.</Text>
          {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <PrimaryButton label={busy ? 'Requesting deletion…' : 'Permanently delete account'}
            style={styles.danger} disabled={busy} onPress={submit} />
        </ActionSheet>
      )}
    </>
  );
}

export default function DeleteAccount() {
  const { user } = useAuth();
  const [receipt, setReceipt] = useState<DeletionReceipt>();
  useFocusEffect(useCallback(() => { takeDeletionReview(); }, []));
  function back() {
    if (router.canGoBack()) router.back();
    else router.replace(user?.onboarding_completed ? '/account' : '/');
  }
  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content}>
        {receipt && !user && authSessionLifecycle.isCurrent(receipt.generation) ? (
          <>
            <CheckCircle2 color={theme.accent} size={40} />
            <Text accessibilityRole="header" style={styles.title}>Deletion requested</Text>
            <Text accessibilityLiveRegion="polite" style={styles.intro}>Your profile is hidden and your sessions have ended. We’ll finish removing your data in the background.</Text>
            <Text style={styles.label}>Request ID</Text>
            <Text selectable style={styles.body}>{receipt.requestId}</Text>
            {receipt.localCleanupFailed && <Text style={styles.error}>Some files may remain on this device. Clear Weave’s local data to remove them.</Text>}
            <PrimaryButton label="Done" onPress={() => router.replace('/(auth)/login')} />
          </>
        ) : (
          <>
            <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back} style={styles.back}>
              <ArrowLeft size={22} color={theme.text} />
              <Text style={styles.label}>Back</Text>
            </Pressable>
            <Review key={user?.user_id ?? 'anonymous'} onAccepted={setReceipt} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.canvas },
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 20, paddingBottom: 40, gap: 18 },
  back: { minHeight: 48, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 8 },
  title: { fontFamily: 'NataSans-Bold', fontSize: 30, color: theme.text },
  intro: { fontFamily: 'NataSans-Regular', fontSize: 16, lineHeight: 24, color: theme.textStrong },
  label: { fontFamily: 'NataSans-SemiBold', fontSize: 16, lineHeight: 22, color: theme.text },
  panel: { backgroundColor: theme.surface, borderRadius: 18, gap: 20, padding: 16 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  detail: { flex: 1, gap: 5 },
  body: { fontFamily: 'NataSans-Regular', fontSize: 15, lineHeight: 22, color: theme.textPrimary },
  danger: { backgroundColor: '#FF8279', paddingHorizontal: 12 },
  error: { fontFamily: 'NataSans-SemiBold', fontSize: 15, color: '#FF968C' },
});
