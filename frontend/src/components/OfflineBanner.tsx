/**
 * A calm strip saying the phone is offline (FEAT-016): neutral, not the
 * accent, because losing the connection is a state, not an error. Hairline
 * rule, as a row is ruled within a section.
 */

import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {OFFLINE_STRINGS as T} from '@/constants/strings';
import {borderWidth, colors, sizes, spacing, typography} from '@styles/theme';

import {Icon} from './Icon';

export function OfflineBanner({
  visible,
}: {
  visible: boolean;
}): React.JSX.Element | null {
  if (!visible) {
    return null;
  }
  return (
    <View
      style={styles.banner}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      testID="offline-banner">
      <Icon name="wifi-off" size={sizes.iconSm} color={colors.textSecondary} />
      <View style={styles.text}>
        <Text style={styles.title}>{T.TITLE}</Text>
        <Text style={styles.message}>{T.MESSAGE}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s10,
    backgroundColor: colors.neutral100,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  text: {flex: 1},
  title: {...typography.smallStrong, color: colors.textPrimary},
  message: {...typography.caption, color: colors.textSecondary},
});
