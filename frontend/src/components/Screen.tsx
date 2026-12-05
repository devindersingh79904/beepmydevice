/**
 * Screen shell: safe-area insets, the app background and the status bar style.
 *
 * Android draws every app edge-to-edge from target API 35, behind a
 * transparent status bar and navigation bar, so the insets on all four sides
 * are this component's job rather than the system's. The background fills the
 * inset areas, which is what keeps the bars legible over the design.
 */

import React from 'react';
import {StatusBar, StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {colors} from '@styles/theme';

interface ScreenProps {
  children: React.ReactNode;
  /** The primary-colour background, with light status bar icons over it. */
  accent?: boolean;
}

export function Screen({
  children,
  accent = false,
}: ScreenProps): React.JSX.Element {
  return (
    <SafeAreaView style={[styles.screen, accent ? styles.accent : null]}>
      <StatusBar barStyle={accent ? 'light-content' : 'dark-content'} />
      <View style={styles.content}>{children}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  accent: {backgroundColor: colors.primary},
  content: {flex: 1},
});
