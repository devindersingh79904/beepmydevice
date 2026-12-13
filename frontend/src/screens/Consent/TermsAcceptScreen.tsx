/**
 * Accept a new version of the Terms of Service and Privacy Policy (D11). The
 * first acceptance is never made here: it is the checkbox on Sign up (an
 * account) or on Join network (a guest). This screen is reached only when
 * TERMS_VERSION has moved past what was accepted:
 *
 * - signed out, by an install that accepted an earlier version as a guest. It
 *   may sign in instead, and is then asked as the account, at most once;
 * - signed in, by an account whose server record is out of date and whose
 *   install does not hold the current version either (when it does, the
 *   server is told without this screen; `useTermsSync`).
 *
 * Accepting as an account is also recorded on this install by `useTermsSync`,
 * so signing out later asks for nothing again.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ErrorAlert,
  Logo,
  Screen,
  TermsConsent,
} from '@components/index';
import {LEGAL_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import type {ConsentStackParamList} from '@/navigation/ConsentNavigator';
import {colors, spacing, typography} from '@styles/theme';

type Navigation = NativeStackNavigationProp<
  ConsentStackParamList,
  'TermsAccept'
>;

interface ActionsProps {
  canAccept: boolean;
  isSubmitting: boolean;
  onAccept: () => Promise<void>;
  /** The way out that is not accepting: sign out, or sign in instead. */
  exit: {label: string; onPress: () => Promise<void> | void};
}

function Actions({
  canAccept,
  isSubmitting,
  onAccept,
  exit,
}: ActionsProps): React.JSX.Element {
  const runSafely = useRunSafely();
  return (
    <View style={styles.actions}>
      <Button
        label={T.ACCEPT_BUTTON}
        onPress={() => runSafely(onAccept)}
        disabled={!canAccept}
        isLoading={isSubmitting}
      />
      <Button
        label={exit.label}
        variant="ghost"
        onPress={() => runSafely(async () => exit.onPress())}
      />
    </View>
  );
}

export function TermsAcceptScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {isAuthenticated, user, acceptTerms, logout} = useAuth();
  const consent = useConsent();
  const {errors, clearErrors} = useErrors();
  const [hasAgreed, setAgreed] = useState(false);
  const [isSubmitting, setSubmitting] = useState(false);

  // Whoever accepted an earlier version is told what changed. Signed out, this
  // screen is only reached by a guest whose accepted version is out of date.
  const isUpdate = isAuthenticated
    ? user?.terms_version !== null
    : consent.hasStaleTerms;

  const onAccept = async (): Promise<void> => {
    setSubmitting(true);
    try {
      await (isAuthenticated ? acceptTerms() : consent.acceptTerms());
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <ScrollView contentContainerStyle={styles.content}>
        <Logo variant="auth" />
        <Text style={styles.title}>
          {isUpdate ? T.UPDATED_HEADING : T.ACCEPT_HEADING}
        </Text>
        <Text style={styles.intro}>
          {isUpdate ? T.UPDATED_INTRO : T.ACCEPT_INTRO}
        </Text>
        <TermsConsent
          checked={hasAgreed}
          onChange={setAgreed}
          onOpenTerms={() => navigation.navigate('Legal', {document: 'terms'})}
          onOpenPrivacy={() =>
            navigation.navigate('Legal', {document: 'privacy'})
          }
        />
        <Actions
          canAccept={hasAgreed}
          isSubmitting={isSubmitting}
          onAccept={onAccept}
          exit={
            isAuthenticated
              ? {label: T.SIGN_OUT, onPress: logout}
              : {label: T.SIGN_IN_INSTEAD, onPress: consent.deferTerms}
          }
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    gap: spacing.s20,
    paddingHorizontal: spacing.s20,
    paddingVertical: spacing.s24,
  },
  title: {...typography.authTitle, color: colors.textPrimary},
  intro: {...typography.bodyLarge, color: colors.textSecondary},
  actions: {gap: spacing.s8},
});
