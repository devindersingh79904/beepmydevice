/**
 * Password reset request. Never reveals whether the address has an account:
 * the server answers the same either way, and so does the confirmation. A
 * request that was refused or never arrived stays on the form with the reason
 * in the banner, rather than claiming a link is on its way.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ErrorAlert,
  FormScrollView,
  Icon,
  Screen,
  TextField,
} from '@components/index';
import {useErrors} from '@hooks/useErrors';
import {usePassword} from '@hooks/usePassword';
import {useRunSafely} from '@hooks/useRunSafely';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, sizes, spacing, typography} from '@styles/theme';

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Navigation = NativeStackNavigationProp<
  AuthStackParamList,
  'ForgotPassword'
>;

export function ForgotPasswordScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {errors, clearErrors, fieldErrors} = useErrors();
  const runSafely = useRunSafely();
  const {requestPasswordReset} = usePassword();

  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [isSubmitting, setSubmitting] = useState(false);
  const [isSent, setSent] = useState(false);

  const onSubmit = async (): Promise<void> => {
    const trimmed = email.trim();
    if (!EMAIL_PATTERN.test(trimmed)) {
      setEmailError('Enter a valid email address');
      return;
    }

    setSubmitting(true);
    try {
      setSent(await requestPasswordReset(trimmed));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        {isSent ? (
          <View style={styles.confirmation}>
            <Icon name="check" size={sizes.iconLg} color={colors.primary} />
            <Text style={styles.title}>Check your email</Text>
            <Text style={styles.subtitle}>
              {`If ${email.trim()} has an account, a reset link is on its way. The link works once and expires in an hour.`}
            </Text>
          </View>
        ) : (
          <>
            <Text style={styles.title}>Reset password</Text>
            <Text style={styles.subtitle}>
              We'll email you a link to set a new one.
            </Text>
            <View style={styles.field}>
              <TextField
                label="Email"
                testID="forgot-email"
                value={email}
                onChangeText={value => {
                  setEmail(value);
                  setEmailError(undefined);
                }}
                placeholder="you@example.com"
                keyboardType="email-address"
                error={emailError ?? fieldErrors.email}
              />
            </View>
            <Button
              label="Send reset link"
              onPress={() => runSafely(onSubmit)}
              isLoading={isSubmitting}
            />
          </>
        )}

        <Pressable
          accessibilityRole="link"
          onPress={() => navigation.popTo('Login')}
          style={styles.back}>
          <Text style={styles.link}>Back to sign in</Text>
        </Pressable>
      </FormScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.s20,
    paddingBottom: spacing.s24,
  },
  confirmation: {gap: spacing.s12},
  title: {...typography.authTitle, color: colors.textPrimary},
  subtitle: {
    ...typography.bodyLarge,
    color: colors.textSecondary,
    marginTop: spacing.s6,
    marginBottom: spacing.s28,
  },
  field: {marginBottom: spacing.s24},
  back: {alignSelf: 'center', marginTop: spacing.s24},
  link: {...typography.smallStrong, color: colors.primaryDarker},
});
