/**
 * The prominent disclosure shown before location is first asked for
 * (PLAY-006): what is read, why, where it goes, and what it is not used for.
 */

import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {DISCLOSURE_STRINGS as T} from '@/constants/strings';
import {colors, sizes, spacing, typography} from '@styles/theme';

import {Button} from './Button';
import {Icon} from './Icon';

interface LocationDisclosureProps {
  onContinue: () => void;
  onNotNow: () => void;
  isBusy?: boolean;
}

export function LocationDisclosure({
  onContinue,
  onNotNow,
  isBusy = false,
}: LocationDisclosureProps): React.JSX.Element {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Icon name="wifi" size={sizes.iconLg} color={colors.primary} />
      <Text style={styles.heading}>{T.HEADING}</Text>
      <View style={styles.points}>
        {T.POINTS.map(point => (
          <View key={point} style={styles.point}>
            <Icon
              name="check"
              size={sizes.iconXs}
              color={colors.primaryDarker}
            />
            <Text style={styles.pointText}>{point}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.footnote}>{T.FOOTNOTE}</Text>
      <View style={styles.actions}>
        <Button label={T.CONTINUE} onPress={onContinue} isLoading={isBusy} />
        <Button label={T.NOT_NOW} variant="ghost" onPress={onNotNow} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.s16,
    paddingHorizontal: spacing.s20,
    paddingVertical: spacing.s24,
  },
  heading: {...typography.authTitle, color: colors.textPrimary},
  points: {gap: spacing.s12},
  point: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s10},
  pointText: {...typography.prose, color: colors.textPrimary, flex: 1},
  footnote: {...typography.caption, color: colors.textSecondary},
  actions: {gap: spacing.s8, marginTop: spacing.s8},
});
