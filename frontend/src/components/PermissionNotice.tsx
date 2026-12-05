/**
 * Says why this phone cannot be found or beeped, with the one action that
 * fixes it. Accent-ruled, like every attention state in this design.
 */

import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {borderWidth, colors, spacing, typography} from '@styles/theme';

import {Button} from './Button';

export interface PermissionNoticeProps {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}

export function PermissionNotice({
  title,
  message,
  actionLabel,
  onAction,
}: PermissionNoticeProps): React.JSX.Element {
  return (
    <View style={styles.notice} accessibilityRole="alert">
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.message}>{message}</Text>
      <Button
        label={actionLabel}
        variant="outlineAccent"
        size="card"
        alignStart
        onPress={onAction}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  notice: {
    gap: spacing.s8,
    padding: spacing.s16,
    borderLeftWidth: borderWidth.rule,
    borderLeftColor: colors.primary,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: {...typography.listTitle, color: colors.textPrimary},
  message: {...typography.body, color: colors.textSecondary},
});

/** Several notices, stacked; renders nothing when there are none. */
export function PermissionNotices({
  notices,
}: {
  notices: (PermissionNoticeProps & {key: string})[];
}): React.JSX.Element | null {
  if (notices.length === 0) {
    return null;
  }
  return (
    <View>
      {notices.map(({key, ...notice}) => (
        <PermissionNotice key={key} {...notice} />
      ))}
    </View>
  );
}
