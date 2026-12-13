/** The brand mark in its tile. Raster: View borders cannot draw its arcs. */

import React from 'react';
import {Image, StyleSheet, View} from 'react-native';

import {COMMON_STRINGS} from '@/constants/strings';
import {borderWidth, colors, radius, sizes} from '@styles/theme';

// Metro picks the @2x/@3x variant for the device automatically.
import MARK from '../../assets/images/logo.png';

interface LogoProps {
  /** `splash`: large tile on the accent; `auth`: small outlined tile. */
  variant?: 'splash' | 'auth';
}

export function Logo({variant = 'splash'}: LogoProps): React.JSX.Element {
  const isSplash = variant === 'splash';
  const tile = isSplash ? sizes.splashLogo : sizes.authLogo;
  const mark = isSplash ? sizes.splashLogoIcon : sizes.authLogoIcon;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={COMMON_STRINGS.APP_NAME}
      style={[
        styles.tile,
        {width: tile, height: tile},
        isSplash ? null : styles.outlined,
      ]}>
      <Image
        source={MARK}
        style={{width: mark, height: mark}}
        resizeMode="contain"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    // The mark was exported on this exact colour, so no edge shows.
    backgroundColor: colors.background,
    borderRadius: radius.none,
  },
  outlined: {
    borderWidth: borderWidth.rule,
    borderColor: colors.textPrimary,
  },
});
