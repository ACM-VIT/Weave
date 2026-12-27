import { type PropsWithChildren } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { REFERENCE_THEME as theme } from '@/constants/theme';
import { KeyboardSurface } from '@/components/keyboard/keyboard-layout';
import { useModalScrollLock } from '@/hooks/use-modal-scroll-lock';

/** Mount only while open. The platform modal owns focus and the back gesture. */
export function ActionSheet({ title, children, onClose, closeLabel = 'Cancel', busy = false }: PropsWithChildren<{
  title: string;
  onClose: () => void;
  closeLabel?: string;
  busy?: boolean;
}>) {
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  useModalScrollLock(true);
  const close = onClose;
  const label = busy ? 'Close' : closeLabel;
  return (
    <Modal transparent visible animationType={reducedMotion ? 'none' : 'fade'} onRequestClose={close}>
      <KeyboardSurface style={[styles.overlay, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 12 }]}>
        <Pressable accessible={false} focusable={false} onPress={close} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={styles.panel}>
          <ScrollView bounces={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            {children}
            <Pressable cssInterop={false} accessibilityRole="button" accessibilityLabel={label} onPress={close}
              style={({pressed}) => [styles.cancel, pressed && styles.pressed]}>
              <Text style={styles.cancelText}>{label}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </KeyboardSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 12, backgroundColor: 'rgba(0,0,0,0.65)' },
  panel: { width: '100%', maxWidth: 480, maxHeight: '100%', flexShrink: 1, backgroundColor: theme.surface,
    borderRadius: 24, borderWidth: StyleSheet.hairlineWidth, borderColor: theme.border, overflow: 'hidden' },
  content: { padding: 16, gap: 12 },
  title: { fontFamily: 'NataSans-Bold', fontSize: 19, lineHeight: 26, color: theme.text },
  cancel: { minHeight: 48, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.surfaceElevated, borderRadius: 14 },
  cancelText: { color: theme.text, fontFamily: 'NataSans-SemiBold', fontSize: 16 },
  pressed: { opacity: 0.72 },
});
