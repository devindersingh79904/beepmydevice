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
import {
  AUTH_FORM_STRINGS as F,
  INVITE_STRINGS,
  LOGIN_STRINGS as T,
} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useErrors} from '@hooks/useErrors';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely} from '@hooks/useRunSafely';
import {useSetupNotices} from '@hooks/useSetupNotices';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, spacing, typography} from '@styles/theme';
import {isValidEmail} from '@utils/validation';

type Navigation = NativeStackNavigationProp<AuthStackParamList, 'Login'>;

interface LoginForm {
  email: string;
  password: string;
  emailError: string | undefined;
  passwordError: string | undefined;
  isSubmitting: boolean;
  changeEmail: (value: string) => void;
  changePassword: (value: string) => void;
  submit: () => Promise<void>;
}

/** The form's state: local checks first, then the context's login. */
function useLoginForm(): LoginForm {
  const {login} = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  // Local: the context's isLoading means session restore, true on first mount.
  const [isSubmitting, setSubmitting] = useState(false);

  const submit = async (): Promise<void> => {
    const trimmed = email.trim();
    const emailValid = isValidEmail(trimmed);
    const passwordValid = password.length > 0;

    setEmailError(emailValid ? undefined : F.EMAIL_INVALID);
    setPasswordError(passwordValid ? undefined : F.PASSWORD_REQUIRED);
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

  const changeEmail = (value: string): void => {
    setEmail(value);
    setEmailError(undefined);
  };
  const changePassword = (value: string): void => {
    setPassword(value);
    setPasswordError(undefined);
  };

  return {
    email,
    password,
    emailError,
    passwordError,
    isSubmitting,
    changeEmail,
    changePassword,
    submit,
  };
}

/** "Prompt  Link" on one centred line. */
function FooterLink({
  prompt,
  link,
  onPress,
}: {
  prompt: string;
  link: string;
  onPress: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.footer}>
      <Text style={styles.footerText}>{prompt}</Text>
      <Pressable accessibilityRole="link" onPress={onPress}>
        <Text style={styles.link}>{link}</Text>
      </Pressable>
    </View>
  );
}

function LoginFields({form}: {form: LoginForm}): React.JSX.Element {
  const {fieldErrors} = useErrors();
  return (
    <>
      <View style={styles.field}>
        <TextField
          label={F.EMAIL_LABEL}
          testID="login-email"
          value={form.email}
          onChangeText={form.changeEmail}
          placeholder={F.EMAIL_PLACEHOLDER}
          keyboardType="email-address"
          error={form.emailError ?? fieldErrors.email}
        />
      </View>
      <TextField
        label={F.PASSWORD_LABEL}
        testID="login-password"
        value={form.password}
        onChangeText={form.changePassword}
        placeholder={F.PASSWORD_PLACEHOLDER}
        secure
        error={form.passwordError ?? fieldErrors.password}
      />
    </>
  );
}

export function LoginScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {errors, clearErrors} = useErrors();
  const runSafely = useRunSafely();
  const {deviceId} = useRegistration();
  const notices = useSetupNotices();
  const showNotices = deviceId !== null && notices.length > 0;
  const form = useLoginForm();

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        <View style={styles.logo}>
          <Logo variant="auth" />
        </View>
        <Text style={styles.title}>{T.TITLE}</Text>
        <Text style={styles.subtitle}>{T.SUBTITLE}</Text>
        <LoginFields form={form} />
        <Pressable
          accessibilityRole="link"
          onPress={() => navigation.navigate('ForgotPassword')}
          style={styles.forgot}>
          <Text style={styles.link}>{T.FORGOT_LINK}</Text>
        </Pressable>
        <Button
          label={T.SUBMIT}
          onPress={() => runSafely(form.submit)}
          isLoading={form.isSubmitting}
        />
        <FooterLink
          prompt={T.NO_ACCOUNT}
          link={T.SIGN_UP}
          onPress={() => navigation.navigate('Register')}
        />
        <FooterLink
          prompt={INVITE_STRINGS.LOGIN_PROMPT}
          link={INVITE_STRINGS.LOGIN_LINK}
          onPress={() => navigation.navigate('JoinNetwork')}
        />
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
