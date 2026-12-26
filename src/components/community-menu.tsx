import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, Flag } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { changeBlock, reasons, report, type ReportReason, type ReportTarget } from '@/api/safety';
import { ActionSheet } from '@/components/action-sheet';
import { REFERENCE_THEME as theme } from '@/constants/theme';

type Props = {
  viewer: string;
  subject?: string;
  name: string;
  target: ReportTarget;
  onClose: () => void;
  onBlocked: () => void;
};

export function CommunityMenu({ viewer, subject, name, target, onClose, onBlocked }: Props) {
  const client = useQueryClient();
  const [step, setStep] = useState<'menu' | 'report' | 'block' | 'sent'>('menu');
  const [reason, setReason] = useState<ReportReason | null>(null);
  const action = useMutation({
    networkMode: 'always',
    mutationFn: async (choice: 'report' | 'block') => {
      if (choice === 'report' && reason) await report(viewer, target, reason);
      else if (choice === 'block' && subject) await changeBlock(client, viewer, subject, true);
      else throw new Error('Select an action to continue.');
    },
  });
  const label = target.kind === 'board' ? 'List' : target.kind;
  const close = () => {
    if (action.isPending || step === 'menu' || step === 'sent') onClose();
    else { action.reset(); setStep('menu'); }
  };
  return (
    <ActionSheet title={step === 'menu' ? name : step === 'block' ? `Block ${name}?`
      : step === 'report' ? `Report ${label}` : 'Report sent'}
      busy={action.isPending} onClose={close} closeLabel={step === 'sent' ? 'Done' : 'Cancel'}>
      {step === 'menu' || step === 'sent' ? <>
        {step === 'sent' ? (
          <Text accessibilityLiveRegion="polite" style={styles.body}>Thanks for letting us know. Your report is queued for review.</Text>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setStep('report')} style={styles.row}>
            <Flag size={20} color={theme.text} /><Text style={styles.label}>Report {label}</Text>
          </Pressable>
        )}
        {subject && subject !== viewer && (
          <Pressable accessibilityRole="button" onPress={() => setStep('block')} style={styles.row}>
            <Ban size={20} color={theme.danger} /><Text style={[styles.label, styles.danger]}>Block {name}</Text>
          </Pressable>
        )}
      </> : step === 'report' ? <>
        <Text style={styles.body}>What’s wrong? Your identity stays private from the person you report.</Text>
        <View>
          {(Object.keys(reasons) as ReportReason[]).map(key => (
            <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: reason === key }}
              disabled={action.isPending} style={styles.row} onPress={() => setReason(key)}>
              <Text style={styles.label}>{reasons[key]}</Text>
              {reason === key && <Check size={20} color={theme.accent} />}
            </Pressable>
          ))}
        </View>
        <Pressable accessibilityRole="button" disabled={!reason || action.isPending}
          style={[styles.confirm, !reason && styles.disabled]}
          onPress={() => action.mutate('report', { onSuccess: () => setStep('sent') })}>
          <Text style={styles.confirmText}>{action.isPending ? 'Sending…' : 'Send report'}</Text>
        </Pressable>
      </> : <>
        <Text style={styles.body}>You’ll stop following each other. You won’t see each other’s profiles, comments or public Lists. You can unblock them in Account and safety.</Text>
        <Pressable accessibilityRole="button" disabled={action.isPending} style={[styles.confirm, styles.destructive]}
          onPress={() => action.mutate('block', { onSuccess: onBlocked })}>
          <Text style={styles.confirmText}>{action.isPending ? 'Blocking…' : 'Confirm block'}</Text>
        </Pressable>
      </>}
      {action.isError && <Text accessibilityRole="alert" style={styles.danger}>{action.error.message}</Text>}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  label: { flex: 1, fontFamily: 'NataSans-SemiBold', fontSize: 16, color: theme.text },
  body: { fontFamily: 'NataSans-Regular', fontSize: 15, lineHeight: 23, color: theme.textPrimary },
  confirm: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: theme.accent },
  confirmText: { color: '#07130A', fontFamily: 'NataSans-Bold', fontSize: 16 },
  disabled: { opacity: 0.5 },
  destructive: { backgroundColor: '#FF918C' },
  danger: { color: '#FF918C' },
});
