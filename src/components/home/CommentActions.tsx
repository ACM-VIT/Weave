import { useMutation } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput } from 'react-native';

import { deleteComment, editComment, type CommentRecord } from '../../api/comments';
import { ActionSheet } from '@/components/action-sheet';
import { CommunityMenu } from '@/components/community-menu';
import { REFERENCE_THEME as theme } from '@/constants/theme';

export type CommentChange = { edited: CommentRecord } | { remaining: number };

export function CommentActions({ viewer, comment, name, onClose, onChange }: {
  viewer: string;
  comment: CommentRecord;
  name: string;
  onClose: () => void;
  onChange: (result: CommentChange) => void;
}) {
  const [step, setStep] = useState<'menu' | 'edit' | 'delete'>('menu');
  const [draft, setDraft] = useState(comment.comment);
  const action = useMutation({
    networkMode: 'always',
    mutationFn: async (choice: 'edit' | 'delete'): Promise<CommentChange> => choice === 'edit'
      ? { edited: await editComment(viewer, comment, draft) }
      : { remaining: await deleteComment(viewer, comment.comment_id) },
    onSuccess: onChange,
  });
  if (viewer !== comment.user_id) {
    return <CommunityMenu viewer={viewer} name={name} subject={comment.user_id}
      target={{ kind: 'comment', id: comment.comment_id }} onClose={onClose} onBlocked={onClose} />;
  }
  const editing = step === 'edit';
  const disabled = action.isPending || (editing && (!draft.trim() || draft.trim() === comment.comment));
  return (
    <ActionSheet title={step === 'menu' ? 'Your comment' : editing ? 'Edit comment' : 'Delete comment?'}
      busy={action.isPending} onClose={onClose}>
      {step === 'menu' ? <>
        <Text numberOfLines={3} style={styles.body}>{comment.comment}</Text>
        <Pressable accessibilityRole="button" style={styles.row} onPress={() => setStep('edit')}>
          <Pencil color={theme.text} size={19} /><Text style={styles.label}>Edit comment</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={styles.row} onPress={() => setStep('delete')}>
          <Trash2 color={theme.danger} size={19} /><Text style={[styles.label, styles.danger]}>Delete comment</Text>
        </Pressable>
      </> : <>
        {editing ? (
          <TextInput accessibilityLabel="Edit your comment" multiline autoFocus maxLength={5000}
            editable={!action.isPending} style={styles.input} value={draft}
            onChangeText={value => { setDraft(value); if (action.isError) action.reset(); }} />
        ) : <Text style={styles.body}>This will permanently remove your comment and any replies.</Text>}
        {action.isError && <Text accessibilityRole="alert" style={styles.danger}>{action.error.message}</Text>}
        <Pressable accessibilityRole="button" disabled={disabled}
          style={[styles.button, !editing && styles.destructive, disabled && styles.disabled]}
          onPress={() => action.mutate(step, { onSuccess: onClose })}>
          <Text style={styles.buttonText}>{action.isPending ? (editing ? 'Saving…' : 'Deleting…')
            : editing ? 'Save changes' : 'Delete permanently'}</Text>
        </Pressable>
      </>}
    </ActionSheet>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 48, gap: 12, flexDirection: 'row', alignItems: 'center' },
  label: { fontFamily: 'NataSans-SemiBold', color: theme.text, fontSize: 16 },
  body: { fontFamily: 'NataSans-Regular', color: theme.textSecondary, fontSize: 15, lineHeight: 22 },
  input: { minHeight: 112, maxHeight: 200, padding: 12, borderRadius: 12, textAlignVertical: 'top',
    fontFamily: 'NataSans-Regular', color: theme.text, fontSize: 16, backgroundColor: theme.canvas },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: theme.accent },
  buttonText: { fontFamily: 'NataSans-Bold', color: '#100D0D', fontSize: 16 },
  danger: { color: '#FF918C' },
  destructive: { backgroundColor: '#FF918C' },
  disabled: { opacity: 0.5 },
});
