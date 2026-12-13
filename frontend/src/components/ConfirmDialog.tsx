/** Base confirmation modal that every confirm in the app is built from. */

import React from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';

import {
  borderWidth,
  colors,
  elevation,
  radius,
  ratios,
  sizes,
  spacing,
  typography,
} from '@styles/theme';

import {COMMON_STRINGS} from '@/constants/strings';

import {Button} from './Button';

interface ConfirmDialogProps {
  visible: boolean;
  title: string;
  /** One-line explanation under the title. */
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  isBusy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Extra content between the message and the buttons. */
  children?: React.ReactNode;
}

export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = COMMON_STRINGS.CANCEL,
  isBusy = false,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps): React.JSX.Element {
  // Inert while busy, so the user is never unsure whether the action went out.
  const dismiss = (): void => {
    if (!isBusy) {
      onCancel();
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={dismiss}>
      <Pressable
        style={styles.scrim}
        accessibilityRole="button"
        accessibilityLabel={COMMON_STRINGS.DISMISS}
        onPress={dismiss}>
        {/* Stops card taps reaching the scrim; hidden from screen readers. */}
        <Pressable
          accessible={false}
          style={[styles.dialog, elevation.dialog]}
          onPress={() => undefined}>
          <Text style={styles.title}>{title}</Text>
          {message !== undefined ? (
            <Text style={styles.message}>{message}</Text>
          ) : null}
          {children ?? null}
          <DialogActions
            cancelLabel={cancelLabel}
            confirmLabel={confirmLabel}
            isBusy={isBusy}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

type DialogActionsProps = Pick<
  ConfirmDialogProps,
  'confirmLabel' | 'onConfirm' | 'onCancel'
> & {cancelLabel: string; isBusy: boolean};

/** Cancel and confirm, side by side; cancel is inert while busy. */
function DialogActions({
  cancelLabel,
  confirmLabel,
  isBusy,
  onCancel,
  onConfirm,
}: DialogActionsProps): React.JSX.Element {
  return (
    <View style={styles.actions}>
      <View style={styles.action}>
        <Button
          label={cancelLabel}
          onPress={onCancel}
          disabled={isBusy}
          variant="secondary"
          size="dialog"
        />
      </View>
      <View style={styles.action}>
        <Button
          label={confirmLabel}
          onPress={onConfirm}
          isLoading={isBusy}
          variant="primary"
          size="dialog"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.scrim,
  },
  dialog: {
    width: ratios.dialogWidth,
    maxWidth: sizes.dialogMaxWidth,
    backgroundColor: colors.background,
    borderRadius: radius.none,
    borderTopWidth: borderWidth.accentBar,
    borderTopColor: colors.primary,
    padding: spacing.s20,
  },
  title: {...typography.dialogTitle, color: colors.textPrimary},
  message: {
    ...typography.small,
    color: colors.textSecondary,
    marginTop: spacing.s8,
  },
  actions: {flexDirection: 'row', gap: spacing.s10, marginTop: spacing.s18},
  action: {flex: 1},
});
