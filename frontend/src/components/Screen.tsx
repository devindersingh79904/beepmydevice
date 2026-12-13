/**
 * Screen shell: safe-area insets, the app background and the status bar style.
 *
 * Android draws every app edge-to-edge from target API 35, behind a
 * transparent status bar and navigation bar, so the insets on all four sides
 * are this component's job rather than the system's. The background fills the
 * inset areas, which is what keeps the bars legible over the design.
 *
 * It also shows the offline banner, read from ConnectivityContext: app-wide
 * state the shell owns, like the insets, so no screen has to pass it in.
 */

import React from 'react';
import {StatusBar, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {useIsOnline} from '@context/ConnectivityContext';
import {colors} from '@styles/theme';

import {OfflineBanner} from './OfflineBanner';

interface ScreenProps {
  children: React.ReactNode;
  /** The primary-colour background, with light status bar icons over it. */
  accent?: boolean;
}

export function Screen({
  children,
  accent = false,
}: ScreenProps): React.JSX.Element {
  const isOnline = useIsOnline();
  return (
    <SafeAreaView style={[styles.screen, accent ? styles.accent : null]}>
      <StatusBar barStyle={accent ? 'light-content' : 'dark-content'} />
      {/* The shell shows it, so every screen says so the same way (FEAT-016). */}
      <OfflineBanner visible={!isOnline} />
      <View style={styles.content}>{children}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  accent: {backgroundColor: colors.primary},
  content: {flex: 1},
});
