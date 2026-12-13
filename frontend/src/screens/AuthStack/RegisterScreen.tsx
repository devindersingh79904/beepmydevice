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
import {REGISTER_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {colors, spacing, typography} from '@styles/theme';
import {
  MIN_PASSWORD_LENGTH,
  PASSWORD_STRENGTH_LEVELS,
  STRONG_PASSWORD_LENGTH,
} from '@utils/constants';

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BAR_INDEXES = Array.from(
  {length: PASSWORD_STRENGTH_LEVELS},
  (_unused, index) => index,
);

type Navigation = NativeStackNavigationProp<AuthStackParamList, 'Register'>;

/** 0 for empty, then one level per length threshold. */
function scorePassword(password: string): number {
  if (password.length === 0) {
    return 0;
  }
  if (password.length >= STRONG_PASSWORD_LENGTH) {
    return PASSWORD_STRENGTH_LEVELS;
  }
  return password.length >= MIN_PASSWORD_LENGTH
    ? PASSWORD_STRENGTH_LEVELS - 1
    : 1;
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

export function RegisterScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {register} = useAuth();
  const {hasAcceptedTerms} = useConsent();
  const {errors, fieldErrors, clearErrors} = useErrors();
  const runSafely = useRunSafely();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [hasAgreed, setAgreed] = useState(false);
  // Local: the context's isLoading reports session restore, not this submit.
  const [isSubmitting, setSubmitting] = useState(false);

  const emailValid = EMAIL_PATTERN.test(email.trim());
  const score = scorePassword(password);
  const matches = password === confirmation;
  const termsAgreed = hasAcceptedTerms || hasAgreed;
  const canSubmit =
    emailValid &&
    score >= PASSWORD_STRENGTH_LEVELS - 1 &&
    matches &&
    termsAgreed;

  const emailHint =
    email.length === 0
      ? undefined
      : emailValid
        ? T.EMAIL_VALID
        : T.EMAIL_TYPING;
  const emailHintTone: FieldHintTone = emailValid ? 'positive' : 'neutral';

  const onSubmit = async (): Promise<void> => {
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

  return (
    <Screen>
      <ErrorAlert errors={errors} onDismiss={clearErrors} />
      <FormScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>{T.TITLE}</Text>
        <Text style={styles.subtitle}>{T.SUBTITLE}</Text>

        <View style={styles.field}>
          <TextField
            label={T.EMAIL_LABEL}
            testID="register-email"
            value={email}
            onChangeText={setEmail}
            placeholder={T.EMAIL_PLACEHOLDER}
            keyboardType="email-address"
            error={fieldErrors.email}
            hint={emailHint}
            hintTone={emailHintTone}
          />
        </View>

        <View style={styles.field}>
          <TextField
            label={T.PASSWORD_LABEL}
            testID="register-password"
            value={password}
            onChangeText={setPassword}
            placeholder={T.passwordPlaceholder(MIN_PASSWORD_LENGTH)}
            secure
            error={fieldErrors.password}
          />
          {password.length > 0 ? <StrengthMeter score={score} /> : null}
        </View>

        <View style={styles.fieldWide}>
          <TextField
            label={T.CONFIRM_LABEL}
            testID="register-confirmation"
            value={confirmation}
            onChangeText={setConfirmation}
            placeholder={T.CONFIRM_PLACEHOLDER}
            secure
            hint={
              confirmation.length === 0
                ? undefined
                : matches
                  ? T.PASSWORDS_MATCH
                  : T.PASSWORDS_DIFFER
            }
            hintTone={matches ? 'positive' : 'error'}
          />
        </View>

        <View style={styles.consent}>
          <TermsConsent
            checked={hasAgreed}
            onChange={setAgreed}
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
          onPress={() => runSafely(onSubmit)}
          disabled={!canSubmit}
          isLoading={isSubmitting}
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
