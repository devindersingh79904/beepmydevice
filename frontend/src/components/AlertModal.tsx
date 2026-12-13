/** Alert confirmation; the network line shows the shared-WiFi trust check. */

import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {colors, radius, sizes, spacing, typography} from '@styles/theme';
import {ALERT_MODAL_STRINGS, DEVICE_STRINGS} from '@/constants/strings';
import {getDeviceName, getDeviceTypeLabel} from '@utils/helpers';
import type {Device} from '@/types/device';

import {ConfirmDialog} from './ConfirmDialog';
import {Icon} from './Icon';

interface AlertModalProps {
  device: Device | null;
  visible: boolean;
  isSending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  networkName?: string;
  /** The dialog stays open on failure so the send can be retried. */
  errorMessage?: string;
}

export function AlertModal({
  device,
  visible,
  isSending,
  onConfirm,
  onCancel,
  networkName,
  errorMessage,
}: AlertModalProps): React.JSX.Element | null {
  if (device === null) {
    return null;
  }

  const name = getDeviceName(device);

  return (
    <ConfirmDialog
      visible={visible}
      title={ALERT_MODAL_STRINGS.TITLE}
      confirmLabel={
        isSending ? ALERT_MODAL_STRINGS.SENDING : DEVICE_STRINGS.SEND_ALERT
      }
      isBusy={isSending}
      onConfirm={onConfirm}
      onCancel={onCancel}>
      <View style={styles.target}>
        <Icon name="smartphone" size={sizes.iconLg} />
        <View style={styles.targetText}>
          <Text style={styles.name}>{name}</Text>
          <Text style={styles.type}>
            {getDeviceTypeLabel(device.device_type)}
          </Text>
          {networkName !== undefined ? (
            <Text style={styles.network}>
              {ALERT_MODAL_STRINGS.networkLine(networkName)}
            </Text>
          ) : null}
        </View>
      </View>
      <Text style={styles.note}>{ALERT_MODAL_STRINGS.NOTE}</Text>
      {errorMessage !== undefined ? (
        <Text style={styles.error}>
          {ALERT_MODAL_STRINGS.errorLine(errorMessage)}
        </Text>
      ) : null}
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    backgroundColor: colors.neutral200,
    borderRadius: radius.none,
    padding: spacing.s12,
    marginTop: spacing.s14,
  },
  targetText: {flex: 1},
  name: {...typography.listTitle, color: colors.textPrimary},
  type: {...typography.small, color: colors.textSecondary},
  network: {...typography.smallStrong, color: colors.textTertiary},
  note: {
    ...typography.small,
    color: colors.textSecondary,
    marginTop: spacing.s12,
  },
  error: {
    ...typography.captionStrong,
    color: colors.errorText,
    marginTop: spacing.s10,
  },
});
