/** Screen shell: safe-area insets plus the app background. */

import React from 'react';
import {StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import type {Edge} from 'react-native-safe-area-context';

import {colors} from '@styles/theme';

interface ScreenProps {
  children: React.ReactNode;
  /** Defaults to top and bottom. */
  edges?: readonly Edge[];
  accent?: boolean;
}

const DEFAULT_EDGES: readonly Edge[] = ['top', 'bottom'];

export function Screen({
  children,
  edges = DEFAULT_EDGES,
  accent = false,
}: ScreenProps): React.JSX.Element {
  return (
    <SafeAreaView
      edges={edges}
      style={[styles.screen, accent ? styles.accent : null]}>
      <View style={styles.content}>{children}</View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  accent: {backgroundColor: colors.primary},
  content: {flex: 1},
});
