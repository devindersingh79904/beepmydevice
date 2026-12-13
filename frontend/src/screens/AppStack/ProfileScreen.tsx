/** Profile: email and password change. */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {StyleSheet, Text, View} from 'react-native';

import {
  Avatar,
  Button,
  ErrorAlert,
  Screen,
  ScreenHeader,
  SectionLabel,
  SettingsSectionHeader,
  TextField,
  Toast,
  FormScrollView,
} from '@components/index';
import {
  AUTH_FORM_STRINGS as F,
  PROFILE_STRINGS as T,
} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useErrors} from '@hooks/useErrors';
import {usePassword} from '@hooks/usePassword';
import {useRunSafely} from '@hooks/useRunSafely';
import {useToast} from '@hooks/useToast';
import type {ToastTone} from '@/types/ui';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {colors, spacing, typography} from '@styles/theme';
import {MIN_PASSWORD_LENGTH} from '@utils/constants';
import {formatDate} from '@utils/helpers';
import {isValidPassword} from '@utils/validation';

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Profile'>;

interface PasswordForm {
  currentPassword: string;
  setCurrentPassword: (value: string) => void;
  newPassword: string;
  setNewPassword: (value: string) => void;
  confirmation: string;
  setConfirmation: (value: string) => void;
  matches: boolean;
  canSubmit: boolean;
  isSubmitting: boolean;
  submit: () => Promise<void>;
}

/** The change-password form; the outcome is reported through `notify`. */
function usePasswordForm(
  notify: (tone: ToastTone, text: string) => void,
): PasswordForm {
  const {changePassword} = usePassword();
  const [isSubmitting, setSubmitting] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const matches = newPassword === confirmation;
  const canSubmit =
    currentPassword.length > 0 && isValidPassword(newPassword) && matches;

  const submit = async (): Promise<void> => {
    if (!canSubmit) {
      return;
    }
    setSubmitting(true);
    try {
      const outcome = await changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      if (outcome === 'changed') {
        // Cleared so the form cannot be resubmitted.
        setCurrentPassword('');
        setNewPassword('');
        setConfirmation('');
        notify('success', T.CHANGED);
      } else if (outcome === 'failed') {
        notify('error', T.CHANGE_FAILED);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return {
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmation,
    setConfirmation,
    matches,
    canSubmit,
    isSubmitting,
    submit,
  };
}

function matchHint(form: PasswordForm): string | undefined {
  if (form.confirmation.length === 0) {
    return undefined;
  }
  return form.matches ? F.PASSWORDS_MATCH : F.PASSWORDS_DIFFER;
}

function Identity(): React.JSX.Element {
  const {user} = useAuth();
  return (
    <View style={styles.identity}>
      <Avatar name={user?.email ?? T.AVATAR_FALLBACK} size="large" />
      <View style={styles.identityText}>
        <Text style={styles.email}>{user?.email ?? T.EMAIL_FALLBACK}</Text>
        <Text style={styles.meta}>
          {T.memberSince(formatDate(user?.created_at ?? null))}
        </Text>
      </View>
    </View>
  );
}

function PasswordFields({form}: {form: PasswordForm}): React.JSX.Element {
  const {fieldErrors} = useErrors();
  return (
    <>
      <View style={styles.field}>
        <TextField
          label={T.CURRENT_LABEL}
          value={form.currentPassword}
          onChangeText={form.setCurrentPassword}
          placeholder={F.PASSWORD_PLACEHOLDER}
          secure
          error={fieldErrors.current_password}
        />
      </View>
      <View style={styles.field}>
        <TextField
          label={T.NEW_LABEL}
          value={form.newPassword}
          onChangeText={form.setNewPassword}
          placeholder={T.newPlaceholder(MIN_PASSWORD_LENGTH)}
          secure
          error={fieldErrors.password}
        />
      </View>
      <View style={styles.field}>
        <TextField
          label={T.CONFIRM_LABEL}
          value={form.confirmation}
          onChangeText={form.setConfirmation}
          placeholder={F.REPEAT_PLACEHOLDER}
          secure
          hint={matchHint(form)}
          hintTone={form.matches ? 'positive' : 'error'}
        />
      </View>
    </>
  );
}

export function ProfileScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {errors, clearErrors} = useErrors();
  const runSafely = useRunSafely();
  const {toast, showToast, dismissToast} = useToast();
  const form = usePasswordForm(showToast);

  return (
    <Screen>
      <ScreenHeader title={T.TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <FormScrollView>
          <SettingsSectionHeader>{T.ACCOUNT_SECTION}</SettingsSectionHeader>
          <Identity />
          <SettingsSectionHeader>{T.PASSWORD_SECTION}</SettingsSectionHeader>
          <View style={styles.form}>
            <SectionLabel>{T.CREDENTIALS_LABEL}</SectionLabel>
            <PasswordFields form={form} />
            <Button
              label={T.SUBMIT}
              onPress={() => runSafely(form.submit)}
              disabled={!form.canSubmit}
              isLoading={form.isSubmitting}
            />
          </View>
        </FormScrollView>
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    padding: spacing.s16,
  },
  identityText: {flex: 1},
  email: {...typography.listTitle, color: colors.textPrimary},
  meta: {...typography.small, color: colors.textSecondary},
  form: {padding: spacing.s16},
  field: {marginBottom: spacing.s16},
});
