/**
 * Registration. Validates locally; shows every server field error at once.
 *
 * The terms are accepted here with a checkbox, unless this install already
 * accepted the current version (a guest that joined first): then it says so
 * instead of asking again, and the account records the same version (D11).
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ErrorAlert,
  FormScrollView,
  Screen,
  TermsConsent,
  TextField,
} from '@components/index';
import type {FieldHintTone} from '@components/TextField';
import {TERMS_VERSION} from '@/constants/legal';
import {
  AUTH_FORM_STRINGS as F,
  REGISTER_STRINGS as T,
} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, spacing, typography} from '@styles/theme';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_STRENGTH_LEVELS,
  STRONG_PASSWORD_LENGTH,
} from '@utils/constants';
import {isValidEmail, isValidPassword} from '@utils/validation';

const BAR_INDEXES = Array.from(
  {length: PASSWORD_STRENGTH_LEVELS},
  (_unused, index) => index,
);

type Navigation = NativeStackNavigationProp<AuthStackParamList, 'Register'>;

/**
 * 0 for empty, 1 for anything the API would refuse (too short or longer
 * than MAX_PASSWORD_LENGTH), then one level per length threshold. Validity
 * comes first: a long password is not strong if it cannot be submitted.
 */
export function scorePassword(password: string): number {
  if (password.length === 0) {
    return 0;
  }
  if (!isValidPassword(password)) {
    return 1;
  }
  if (password.length >= STRONG_PASSWORD_LENGTH) {
    return PASSWORD_STRENGTH_LEVELS;
  }
  return PASSWORD_STRENGTH_LEVELS - 1;
}

/** Three bars plus a word -- the word is what carries the meaning. */
function StrengthMeter({score}: {score: number}): React.JSX.Element {
  return (
    <View style={styles.meter}>
      <View style={styles.bars}>
        {BAR_INDEXES.map(index => (
          <View
            key={index}
            style={[styles.bar, index < score ? styles.barOn : styles.barOff]}
          />
        ))}
      </View>
      <Text style={styles.strengthLabel}>{T.STRENGTH_LABELS[score]}</Text>
    </View>
  );
}

interface RegisterForm {
  email: string;
  setEmail: (value: string) => void;
  password: string;
  setPassword: (value: string) => void;
  confirmation: string;
  setConfirmation: (value: string) => void;
  hasAgreed: boolean;
  setAgreed: (value: boolean) => void;
  emailValid: boolean;
  score: number;
  matches: boolean;
  canSubmit: boolean;
  isSubmitting: boolean;
  submit: () => Promise<void>;
}

function useRegisterForm(hasAcceptedTerms: boolean): RegisterForm {
  const {register} = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [hasAgreed, setAgreed] = useState(false);
  // Local: the context's isLoading reports session restore, not this submit.
  const [isSubmitting, setSubmitting] = useState(false);

  const emailValid = isValidEmail(email);
  const score = scorePassword(password);
  const matches = password === confirmation;
  const canSubmit =
    emailValid &&
    isValidPassword(password) &&
    matches &&
    (hasAcceptedTerms || hasAgreed);

  const submit = async (): Promise<void> => {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    try {
      await register({
        email: email.trim(),
        password,
        terms_version: TERMS_VERSION,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return {
    email,
    setEmail,
    password,
    setPassword,
    confirmation,
    setConfirmation,
    hasAgreed,
    setAgreed,
    emailValid,
    score,
    matches,
    canSubmit,
    isSubmitting,
    submit,
  };
}

function emailHintFor(form: RegisterForm): string | undefined {
  if (form.email.length === 0) {
    return undefined;
  }
  return form.emailValid ? T.EMAIL_VALID : T.EMAIL_TYPING;
}

function matchHintFor(form: RegisterForm): string | undefined {
  if (form.confirmation.length === 0) {
    return undefined;
  }
  return form.matches ? F.PASSWORDS_MATCH : F.PASSWORDS_DIFFER;
}

function CredentialFields({form}: {form: RegisterForm}): React.JSX.Element {
  const {fieldErrors} = useErrors();
  const emailHintTone: FieldHintTone = form.emailValid ? 'positive' : 'neutral';
  return (
    <>
      <View style={styles.field}>
        <TextField
          label={F.EMAIL_LABEL}
          testID="register-email"
          value={form.email}
          onChangeText={form.setEmail}
          placeholder={F.EMAIL_PLACEHOLDER}
          keyboardType="email-address"
          error={fieldErrors.email}
          hint={emailHintFor(form)}
          hintTone={emailHintTone}
        />
      </View>
      <View style={styles.field}>
        <TextField
          label={F.PASSWORD_LABEL}
          testID="register-password"
          value={form.password}
          onChangeText={form.setPassword}
          placeholder={T.passwordPlaceholder(MIN_PASSWORD_LENGTH)}
          maxLength={MAX_PASSWORD_LENGTH}
          secure
          error={fieldErrors.password}
        />
        {form.password.length > 0 ? <StrengthMeter score={form.score} /> : null}
      </View>
      <View style={styles.fieldWide}>
        <TextField
          label={T.CONFIRM_LABEL}
          testID="register-confirmation"
          value={form.confirmation}
          onChangeText={form.setConfirmation}
          placeholder={F.REPEAT_PLACEHOLDER}
          maxLength={MAX_PASSWORD_LENGTH}
          secure
          hint={matchHintFor(form)}
          hintTone={form.matches ? 'positive' : 'error'}
        />
      </View>
    </>
  );
}

export function RegisterScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {hasAcceptedTerms} = useConsent();
  const {errors, fieldErrors, clearErrors} = useErrors();
  const runSafely = useRunSafely();
  const form = useRegisterForm(hasAcceptedTerms);

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{T.TITLE}</Text>
        <Text style={styles.subtitle}>{T.SUBTITLE}</Text>
        <CredentialFields form={form} />
        <View style={styles.consent}>
          <TermsConsent
            checked={form.hasAgreed}
            onChange={form.setAgreed}
            onOpenTerms={() =>
              navigation.navigate('Legal', {document: 'terms'})
            }
            onOpenPrivacy={() =>
              navigation.navigate('Legal', {document: 'privacy'})
            }
            error={fieldErrors.terms_version}
            alreadyAccepted={hasAcceptedTerms}
          />
        </View>
        <Button
          label={T.SUBMIT}
          onPress={() => runSafely(form.submit)}
          disabled={!form.canSubmit}
          isLoading={form.isSubmitting}
        />
        <View style={styles.footer}>
          <Text style={styles.footerText}>{T.HAVE_ACCOUNT}</Text>
          <Pressable
            accessibilityRole="link"
            onPress={() => navigation.popTo('Login')}>
            <Text style={styles.link}>{T.SIGN_IN}</Text>
          </Pressable>
        </View>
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
  title: {
    ...typography.authTitle,
    color: colors.textPrimary,
    marginTop: spacing.s16,
  },
  subtitle: {
    ...typography.bodyLarge,
    color: colors.textSecondary,
    marginTop: spacing.s6,
    marginBottom: spacing.s28,
  },
  field: {marginBottom: spacing.s16},
  fieldWide: {marginBottom: spacing.s24},
  meter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s8,
    marginTop: spacing.s6,
  },
  bars: {flex: 1, flexDirection: 'row', gap: spacing.s4},
  bar: {flex: 1, height: spacing.s4},
  barOn: {backgroundColor: colors.primary},
  barOff: {backgroundColor: colors.neutral300},
  strengthLabel: {...typography.captionStrong, color: colors.textTertiary},
  consent: {marginBottom: spacing.s20},
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: spacing.s16,
  },
  footerText: {...typography.body, color: colors.textSecondary},
  link: {...typography.smallStrong, color: colors.primaryDarker},
});
