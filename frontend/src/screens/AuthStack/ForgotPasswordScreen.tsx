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
import {
  AUTH_FORM_STRINGS as F,
  FORGOT_PASSWORD_STRINGS as T,
} from '@/constants/strings';
import {useErrors} from '@hooks/useErrors';
import {usePassword} from '@hooks/usePassword';
import {useRunSafely} from '@hooks/useRunSafely';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, sizes, spacing, typography} from '@styles/theme';
import {isValidEmail} from '@utils/validation';

type Navigation = NativeStackNavigationProp<
  AuthStackParamList,
  'ForgotPassword'
>;

interface ResetForm {
  email: string;
  emailError: string | undefined;
  isSubmitting: boolean;
  isSent: boolean;
  changeEmail: (value: string) => void;
  submit: () => Promise<void>;
}

function useResetForm(): ResetForm {
  const {requestPasswordReset} = usePassword();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | undefined>();
  const [isSubmitting, setSubmitting] = useState(false);
  const [isSent, setSent] = useState(false);

  const submit = async (): Promise<void> => {
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setEmailError(F.EMAIL_INVALID);
      return;
    }

    setSubmitting(true);
    try {
      setSent(await requestPasswordReset(trimmed));
    } finally {
      setSubmitting(false);
    }
  };

  const changeEmail = (value: string): void => {
    setEmail(value);
    setEmailError(undefined);
  };

  return {email, emailError, isSubmitting, isSent, changeEmail, submit};
}

function SentConfirmation({email}: {email: string}): React.JSX.Element {
  return (
    <View style={styles.confirmation}>
      <Icon name="check" size={sizes.iconLg} color={colors.primary} />
      <Text style={styles.title}>{T.SENT_TITLE}</Text>
      <Text style={styles.subtitle}>{T.sentMessage(email)}</Text>
    </View>
  );
}

function RequestForm({form}: {form: ResetForm}): React.JSX.Element {
  const {fieldErrors} = useErrors();
  const runSafely = useRunSafely();
  return (
    <>
      <Text style={styles.title}>{T.TITLE}</Text>
      <Text style={styles.subtitle}>{T.SUBTITLE}</Text>
      <View style={styles.field}>
        <TextField
          label={F.EMAIL_LABEL}
          testID="forgot-email"
          value={form.email}
          onChangeText={form.changeEmail}
          placeholder={F.EMAIL_PLACEHOLDER}
          keyboardType="email-address"
          error={form.emailError ?? fieldErrors.email}
        />
      </View>
      <Button
        label={T.SUBMIT}
        onPress={() => runSafely(form.submit)}
        isLoading={form.isSubmitting}
      />
    </>
  );
}

export function ForgotPasswordScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {errors, clearErrors} = useErrors();
  const form = useResetForm();

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        {form.isSent ? (
          <SentConfirmation email={form.email.trim()} />
        ) : (
          <RequestForm form={form} />
        )}
        <Pressable
          accessibilityRole="link"
          onPress={() => navigation.popTo('Login')}
          style={styles.back}>
          <Text style={styles.link}>{T.BACK}</Text>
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
