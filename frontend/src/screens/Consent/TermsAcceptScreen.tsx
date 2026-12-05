/**
 * Accept the current Terms of Service and Privacy Policy (D11): on first
 * launch while signed out (a guest's acceptance, kept on this install), and
 * again for anyone whenever TERMS_VERSION changes (an account's acceptance is
 * recorded by the server).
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
  /** Only an account can decline: it signs out. */
  onSignOut?: () => Promise<void>;
}

function Actions({
  canAccept,
  isSubmitting,
  onAccept,
  onSignOut,
}: ActionsProps): React.JSX.Element {
  return (
    <View style={styles.actions}>
      <Button
        label={T.ACCEPT_BUTTON}
        onPress={() => {
          onAccept().catch(() => undefined);
        }}
        disabled={!canAccept}
        isLoading={isSubmitting}
      />
      {onSignOut !== undefined ? (
        <Button
          label={T.SIGN_OUT}
          variant="ghost"
          onPress={() => {
            onSignOut().catch(() => undefined);
          }}
        />
      ) : null}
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

  // An account that accepted an earlier version is told what changed.
  const isUpdate = isAuthenticated && user?.terms_version !== null;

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
          onSignOut={isAuthenticated ? logout : undefined}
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
