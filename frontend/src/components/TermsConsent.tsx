/**
 * The unticked "I have read and accept the Terms of Service and Privacy
 * Policy" box, with both documents a tap away (D11).
 */

import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {LEGAL_STRINGS as T} from '@/constants/strings';
import {colors, spacing, typography} from '@styles/theme';

import {Checkbox} from './Checkbox';

interface TermsConsentProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  onOpenTerms: () => void;
  onOpenPrivacy: () => void;
  error?: string;
}

export function TermsConsent({
  checked,
  onChange,
  onOpenTerms,
  onOpenPrivacy,
  error,
}: TermsConsentProps): React.JSX.Element {
  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Checkbox
          checked={checked}
          onChange={onChange}
          accessibilityLabel={T.CONSENT_LABEL}
        />
        <Text style={styles.text}>
          {T.CONSENT_PREFIX}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={onOpenTerms}>
            {T.TERMS_LINK}
          </Text>
          {T.CONSENT_AND}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={onOpenPrivacy}>
            {T.PRIVACY_LINK}
          </Text>
        </Text>
      </View>
      {error !== undefined ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {gap: spacing.s6},
  row: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s12},
  text: {...typography.body, color: colors.textPrimary, flex: 1},
  link: {
    ...typography.body,
    color: colors.primaryDarker,
    textDecorationLine: 'underline',
  },
  error: {...typography.captionStrong, color: colors.errorText},
});
