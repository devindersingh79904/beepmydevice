/**
 * Login. VAL_* errors highlight their field; the rest go to the banner.
 *
 * Setup notices appear here only for a guest: a phone with a device ID while
 * signed out, which still receives alerts and has no other screen to be told
 * on that a revoked permission stopped them. Signing out clears the device ID
 * on the phone, so anyone else sees the canvas's Login unchanged. They sit
 * below the form, so one appearing while somebody types moves nothing above
 * it.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ErrorAlert,
  FormScrollView,
  Logo,
  PermissionNotices,
  Screen,
  TextField,
} from '@components/index';
import {INVITE_STRINGS} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useErrors} from '@hooks/useErrors';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely} from '@hooks/useRunSafely';
import {useSetupNotices} from '@hooks/useSetupNotices';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, spacing, typography} from '@styles/theme';

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

type Navigation = NativeStackNavigationProp<AuthStackParamList, 'Login'>;

export function LoginScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {login} = useAuth();
  const {errors, fieldErrors, clearErrors} = useErrors();
  const runSafely = useRunSafely();
  const {deviceId} = useRegistration();
  const notices = useSetupNotices();
  const showNotices = deviceId !== null && notices.length > 0;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  // Local: the context's isLoading means session restore, true on first mount.
  const [isSubmitting, setSubmitting] = useState(false);

  const onSubmit = async (): Promise<void> => {
    const trimmed = email.trim();
    const emailValid = EMAIL_PATTERN.test(trimmed);
    const passwordValid = password.length > 0;

    setEmailError(emailValid ? undefined : 'Enter a valid email address');
    setPasswordError(passwordValid ? undefined : 'Password is required');
    if (!emailValid || !passwordValid) {
      return;
    }

    setSubmitting(true);
    try {
      await login({email: trimmed, password});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.logo}>
          <Logo variant="auth" />
        </View>
        <Text style={styles.title}>Welcome back</Text>
        <Text style={styles.subtitle}>Sign in to reach your devices</Text>

        <View style={styles.field}>
          <TextField
            label="Email"
            testID="login-email"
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
        <TextField
          label="Password"
          testID="login-password"
          value={password}
          onChangeText={value => {
            setPassword(value);
            setPasswordError(undefined);
          }}
          placeholder="••••••••"
          secure
          error={passwordError ?? fieldErrors.password}
        />

        <Pressable
          accessibilityRole="link"
          onPress={() => navigation.navigate('ForgotPassword')}
          style={styles.forgot}>
          <Text style={styles.link}>Forgot password?</Text>
        </Pressable>

        <Button
          label="Sign in"
          onPress={() => runSafely(onSubmit)}
          isLoading={isSubmitting}
        />

        <View style={styles.footer}>
          <Text style={styles.footerText}>Don't have an account? </Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => navigation.navigate('Register')}>
            <Text style={styles.link}>Sign up</Text>
          </Pressable>
        </View>

        <View style={styles.footer}>
          <Text style={styles.footerText}>{INVITE_STRINGS.LOGIN_PROMPT}</Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => navigation.navigate('JoinNetwork')}>
            <Text style={styles.link}>{INVITE_STRINGS.LOGIN_LINK}</Text>
          </Pressable>
        </View>

        {showNotices ? (
          <View style={styles.notices} testID="login-guest-notices">
            <PermissionNotices notices={notices} />
          </View>
        ) : null}
      </FormScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.s20,
    paddingBottom: spacing.s24,
  },
  logo: {
    alignSelf: 'flex-start',
    marginTop: spacing.s24,
    marginBottom: spacing.s20,
  },
  title: {...typography.authTitle, color: colors.textPrimary},
  subtitle: {
    ...typography.bodyLarge,
    color: colors.textSecondary,
    marginTop: spacing.s6,
    marginBottom: spacing.s28,
  },
  field: {marginBottom: spacing.s16},
  forgot: {
    alignSelf: 'flex-end',
    marginTop: spacing.s8,
    marginBottom: spacing.s24,
  },
  link: {...typography.smallStrong, color: colors.primaryDarker},
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: spacing.s16,
  },
  footerText: {...typography.body, color: colors.textSecondary},
  notices: {marginTop: spacing.s24},
});
