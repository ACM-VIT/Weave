import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { retireHomeFeedForGitHubChange } from '../../utils/feed-repository';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { APP_THEME, Fonts, REFERENCE_THEME, Spacing } from '../../constants/theme';
import { githubImportApi, type GitHubImportApi, type GitHubImportPreview, type GitHubImportStatus, type ImportIdentityDraft } from '../../api/githubImport';

type State = { owner: string; status: GitHubImportStatus | null; preview: GitHubImportPreview | null;
  busy: string | null; error: string; declined: boolean; refreshNeeded: boolean; cleanupNeeded: boolean };
const empty = (owner: string): State => ({ owner, status: null, preview: null, busy: null, error: '', declined: false, refreshNeeded: false, cleanupNeeded: false });

type Props = { userId: string; identityDraft?: ImportIdentityDraft; onSaved: () => Promise<unknown>; onManual?: () => void; onLinkedChange?: (linked: boolean) => void; api?: GitHubImportApi };
export function GitHubImportPanel(props: Props) {
  return <GitHubImportPanelBody key={props.userId} {...props} />;
}
function GitHubImportPanelBody({ userId, identityDraft, onSaved, onManual, onLinkedChange, api = githubImportApi }: Props) {
  const client = useQueryClient();
  const [state, setState] = useState<State>(() => ({ ...empty(userId), busy: 'Loading preferences' }));
  const alive = useRef(false);
  const sequence = useRef(0);
  const request = useRef<AbortController | null>(null);
  const manualAfterCleanup = useRef(false);
  const current = state;
  useEffect(() => { if (state.status) onLinkedChange?.(state.status.linked); }, [onLinkedChange, state.status]);
  const update = (_actor: string, values: Partial<State>) => { if (alive.current) setState(previous => ({ ...previous, ...values })); };

  useEffect(() => {
    const actor = userId;
    const operation = ++sequence.current;
    const controller = new AbortController();
    alive.current = true;
    api.status(controller.signal, userId).then(status => {
      if (!controller.signal.aborted && alive.current && sequence.current === operation) setState({ ...empty(actor), status });
    }).catch(error => {
      if (!controller.signal.aborted && alive.current && sequence.current === operation) setState({ ...empty(actor), error: error instanceof Error ? error.message : 'Unable to load GitHub preferences. Retry below.' });
    });
    return () => { alive.current = false; controller.abort(); request.current?.abort(); };
  }, [api, userId]);

  const run = async (label: string, work: (signal: AbortSignal, isCurrent: () => boolean) => Promise<void>) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const actor = userId, operation = ++sequence.current;
    const isCurrent = () => !controller.signal.aborted && alive.current && sequence.current === operation;
    update(actor, { busy: label, error: '' });
    try { await work(controller.signal, isCurrent); }
    catch (error) { if (isCurrent()) update(actor, { error: error instanceof Error ? error.message : 'Unable to save preferences. Try again.' }); }
    finally { if (isCurrent()) update(actor, { busy: null }); }
  };
  const preview = () => run('Reading public activity', async (signal, isCurrent) => {
    const result = await api.preview(signal, userId);
    if (isCurrent()) update(userId, { preview: result, declined: false });
  });
  const accept = () => run('Saving preferences', async (signal, isCurrent) => {
    if (!current.preview || Date.parse(current.preview.expires_at) <= Date.now()) throw new Error('This preview expired. Read public activity again.');
    if (identityDraft) await api.saveIdentity(identityDraft, signal, userId);
    if (!isCurrent()) return;
    await api.accept(current.preview.snapshot_id, signal, userId);
    if (!isCurrent()) return;
    update(userId, { preview: null, status: { linked: true, active: true, provenance: { collected_at: current.preview.collected_at } }, refreshNeeded: true });
    await retireHomeFeedForGitHubChange(client, userId, isCurrent);
    if (!isCurrent()) return;
    await onSaved();
    if (isCurrent()) update(userId, { refreshNeeded: false });
  });
  const revoke = () => run('Removing imported preferences', async (signal, isCurrent) => {
    await api.revoke(signal, userId);
    if (!isCurrent()) return;
    update(userId, { preview: null, status: { linked: current.status?.linked ?? true, active: false, provenance: {} }, declined: true, refreshNeeded: true, cleanupNeeded: false });
    await retireHomeFeedForGitHubChange(client, userId, isCurrent);
    if (!isCurrent()) return;
    await onSaved();
    if (isCurrent()) update(userId, { refreshNeeded: false });
  });
  const continueManual = (isCurrent: () => boolean, cleanupAcknowledged = false) => {
    if (isCurrent() && manualAfterCleanup.current && (cleanupAcknowledged || !current.cleanupNeeded)) {
      manualAfterCleanup.current = false;
      onManual?.();
    }
  };
  const closePreview = () => run('Closing preview', async (signal, isCurrent) => {
    await api.revoke(signal, userId);
    if (!isCurrent()) return;
    update(userId, { cleanupNeeded: false, refreshNeeded: true,
      status: { linked: current.status?.linked ?? true, active: false, provenance: {} } });
    await retireHomeFeedForGitHubChange(client, userId, isCurrent);
    if (!isCurrent()) return;
    await onSaved();
    if (isCurrent()) update(userId, { refreshNeeded: false });
    continueManual(isCurrent, true);
  });
  const decline = () => {
    const shouldClose = Boolean(current.preview || current.busy === 'Reading public activity' || current.cleanupNeeded);
    request.current?.abort(); sequence.current++;
    update(userId, { preview: null, busy: null, declined: true, error: '', refreshNeeded: false, cleanupNeeded: shouldClose });
    manualAfterCleanup.current = shouldClose;
    // Keep this owner-bound cleanup/retry host mounted until the revoke and
    // profile refresh settle. Leaving first would discard both failure states.
    if (shouldClose) void closePreview();
    else onManual?.();
  };
  const hasSuggestions = current.preview && Object.values(current.preview.suggestions).some(values => values.length > 0);
  return <View style={{ gap: Spacing.two, paddingVertical: Spacing.three, width: '100%' }}>
    <Text accessibilityRole="header" style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.text, fontSize: 18, fontWeight: '700' }}>GitHub activity</Text>
    <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, fontSize: 14, lineHeight: 21 }}>
      Preview suggestions from public repositories you own, star or contribute to. Previewing won’t change your preferences.
    </Text>
    {current.busy ? <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', gap: Spacing.two, alignItems: 'center' }}>
      <ActivityIndicator color={APP_THEME.primary} /><Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong }}>{current.busy}…</Text>
    </View> : null}
    {current.error ? <Text accessibilityRole="alert" style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.danger, fontSize: 14, lineHeight: 21 }}>{current.error}</Text> : null}
    {current.cleanupNeeded ? <ImportButton label="Retry closing preview" onPress={() => void closePreview()} disabled={Boolean(current.busy)} /> : null}
    {current.refreshNeeded && !current.cleanupNeeded ? <ImportButton label="Retry account refresh" onPress={() => void run('Refreshing account', async (_signal, isCurrent) => {
      await retireHomeFeedForGitHubChange(client, userId, isCurrent);
      if (!isCurrent()) return;
      await onSaved(); if (isCurrent()) update(userId, { refreshNeeded: false }); continueManual(isCurrent);
    })} disabled={Boolean(current.busy)} /> : null}
    {current.status?.active ? <>
      <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>Imported {current.status.provenance.collected_at ? new Date(current.status.provenance.collected_at).toLocaleDateString() : 'from public GitHub activity'}. Recommendation updates are prepared asynchronously.</Text>
      <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>Revoke removes unchanged imported fields and keeps later manual edits. It does not disconnect your GitHub login.</Text>
      <ImportButton label="Revoke activity import" onPress={() => void revoke()} disabled={Boolean(current.busy)} />
    </> : current.preview ? <>
      <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.text, lineHeight: 21 }}>Read {current.preview.repository_count} public repositories on {new Date(current.preview.collected_at).toLocaleDateString()}.</Text>
      {current.preview.status === 'partial' ? <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>Some sources were unavailable or reached their limit. These suggestions use only the public activity shown below.</Text> : null}
      {(['skills', 'interests', 'tech_stack'] as const).map(field => <Text key={field} style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>
        {field === 'tech_stack' ? 'Technologies' : field === 'skills' ? 'Skills' : 'Interests'}: {current.preview!.suggestions[field].join(', ') || 'None found'}
      </Text>)}
      {!hasSuggestions ? <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>No usable public preferences were found. Choose your preferences below.</Text> : null}
      {hasSuggestions ? <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>
        {identityDraft ? 'Accepting finishes setup with these suggestions instead of your unsaved picks. ' : 'These suggestions will be added to your saved preferences. '}
        Home will skip familiar projects from this import. You can revoke access to this activity in your profile.
      </Text> : null}
      <ImportButton label={identityDraft ? 'Use preferences and finish setup' : 'Add these preferences'} onPress={() => void accept()} primary disabled={Boolean(current.busy) || !hasSuggestions} />
      <ImportButton label="Read public activity again" onPress={() => void preview()} disabled={Boolean(current.busy)} />
    </> : current.status?.linked && !current.declined ? <ImportButton label="Preview public activity" onPress={() => void preview()} primary disabled={Boolean(current.busy)} />
      : current.status && !current.status.linked ? <Text style={{ fontFamily: Fonts.sans, color: REFERENCE_THEME.textStrong, lineHeight: 21 }}>A verified GitHub login is needed to import activity. You can choose preferences manually.</Text> : null}
    {!current.status && !current.busy ? <ImportButton label="Retry preferences status" onPress={() => void run('Loading preferences', async (signal, isCurrent) => {
      const status = await api.status(signal, userId); if (isCurrent()) update(userId, { status });
    })} /> : null}
    {!current.status?.active ? <ImportButton disabled={current.cleanupNeeded || current.refreshNeeded ||
      (current.busy !== null && !['Loading preferences', 'Reading public activity'].includes(current.busy))} label={current.declined ? 'Show import option' : 'Choose preferences myself'} onPress={() => {
      if (current.declined) { manualAfterCleanup.current = false; update(userId, { declined: false }); } else decline();
    }} /> : null}
  </View>;
}

function ImportButton({ label, onPress, primary = false, disabled = false }: { label: string; onPress: () => unknown; primary?: boolean; disabled?: boolean }) {
  return <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress} style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', alignItems: 'center',
        padding: Spacing.three, borderRadius: 12, borderWidth: 1, borderColor: primary ? APP_THEME.primary : REFERENCE_THEME.border, opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
        backgroundColor: primary ? APP_THEME.primary : REFERENCE_THEME.surfaceElevated })}>
      <Text style={{ fontFamily: Fonts.sans, fontSize: 15, fontWeight: '600', color: primary ? APP_THEME.primaryForeground : REFERENCE_THEME.textStrong }}>{label}</Text>
    </Pressable>;
}
