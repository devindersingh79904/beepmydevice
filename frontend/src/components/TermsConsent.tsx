/**
 * The unticked "I have read and accept the Terms of Service and Privacy
 * Policy" box, with both documents a tap away (D11). With `alreadyAccepted`
 * the box is replaced by a line saying this phone has accepted them, so
 * nobody is asked to tick it a second time.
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
  /** This install already accepted the current version: no box to tick. */
  alreadyAccepted?: boolean;
}

function DocumentLinks({
  onOpenTerms,
  onOpenPrivacy,
}: Pick<TermsConsentProps, 'onOpenTerms' | 'onOpenPrivacy'>): React.JSX.Element {
  return (
    <>
      <Text accessibilityRole="link" style={styles.link} onPress={onOpenTerms}>
        {T.TERMS_LINK}
      </Text>
      {T.CONSENT_AND}
      <Text
        accessibilityRole="link"
        style={styles.link}
        onPress={onOpenPrivacy}>
        {T.PRIVACY_LINK}
      </Text>
    </>
  );
}

export function TermsConsent({
  checked,
  onChange,
  onOpenTerms,
  onOpenPrivacy,
  error,
  alreadyAccepted = false,
}: TermsConsentProps): React.JSX.Element {
  const links = (
    <DocumentLinks onOpenTerms={onOpenTerms} onOpenPrivacy={onOpenPrivacy} />
  );
  return (
    <View style={styles.container}>
      {alreadyAccepted ? (
        <Text style={styles.text} testID="terms-already-accepted">
          {T.ACCEPTED_PREFIX}
          {links}
          {T.ACCEPTED_SUFFIX}
        </Text>
      ) : (
        <View style={styles.row}>
          <Checkbox
            checked={checked}
            onChange={onChange}
            accessibilityLabel={T.CONSENT_LABEL}
          />
          <Text style={styles.text}>
            {T.CONSENT_PREFIX}
            {links}
          </Text>
        </View>
      )}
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
