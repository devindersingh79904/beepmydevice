/**
 * Square checkbox; the platform ones are rounded. The tick is drawn so the
 * states never differ by colour alone.
 */

import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {borderWidth, colors, radius, sizes} from '@styles/theme';

import {Icon} from './Icon';

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  accessibilityLabel: string;
}

export function Checkbox({
  checked,
  onChange,
  accessibilityLabel,
}: CheckboxProps): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{checked}}
      onPress={() => onChange(!checked)}
      // The 20pt box is below the 44pt touch minimum.
      hitSlop={sizes.checkbox}
      style={styles.box}>
      <View style={checked ? styles.filled : styles.empty}>
        {checked ? (
          <Icon name="check" size={sizes.iconXs} color={colors.background} />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {flexShrink: 0},
  empty: {
    width: sizes.checkbox,
    height: sizes.checkbox,
    borderRadius: radius.none,
    borderWidth: borderWidth.rule,
    borderColor: colors.textPrimary,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filled: {
    width: sizes.checkbox,
    height: sizes.checkbox,
    borderRadius: radius.none,
    borderWidth: borderWidth.rule,
    borderColor: colors.primary,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
