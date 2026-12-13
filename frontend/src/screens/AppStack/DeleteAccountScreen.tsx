/**
 * Settings › Account › Delete account (PLAY-002): what goes, a password
 * re-check, then a last confirmation. Success signs out, which swaps stacks.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ConfirmDialog,
  ErrorAlert,
  FormScrollView,
  Icon,
  Screen,
  ScreenHeader,
  TextField,
} from '@components/index';
import {ACCOUNT_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import {colors, sizes, spacing, typography} from '@styles/theme';

/** What deleting removes, and where else it can be done. */
function DeletionSummary(): React.JSX.Element {
  return (
    <>
      <Text style={styles.heading}>{T.DELETE_HEADING}</Text>
      <Text style={styles.prose}>{T.DELETE_INTRO}</Text>
      {T.DELETE_POINTS.map(point => (
        <View key={point} style={styles.point}>
          <Icon name="x" size={sizes.iconXs} color={colors.primaryDarker} />
          <Text style={styles.prose}>{point}</Text>
        </View>
      ))}
      <Text style={styles.note}>{T.WEB_NOTE}</Text>
    </>
  );
}

export function DeleteAccountScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {deleteAccount} = useAuth();
  const {errors, fieldErrors, clearErrors} = useErrors();
  const [password, setPassword] = useState('');
  const [isConfirming, setConfirming] = useState(false);
  const [isDeleting, setDeleting] = useState(false);
  const runSafely = useRunSafely();

  const onConfirm = (): void => {
    setConfirming(false);
    setDeleting(true);
    // A refusal (wrong password) reaches the banner through the context.
    runSafely(async () => {
      try {
        await deleteAccount(password);
      } finally {
        setDeleting(false);
      }
    });
  };

  return (
    <Screen>
      <ScreenHeader title={T.DELETE_TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <FormScrollView contentContainerStyle={styles.content}>
          <DeletionSummary />
          <TextField
            label={T.PASSWORD_LABEL}
            testID="delete-password"
            value={password}
            onChangeText={setPassword}
            placeholder={T.PASSWORD_PLACEHOLDER}
            secure
            error={fieldErrors.password}
          />
          <Button
            label={T.DELETE_BUTTON}
            variant="outlineAccent"
            onPress={() => setConfirming(true)}
            disabled={password.length === 0}
            isLoading={isDeleting}
          />
        </FormScrollView>
      </View>
      <ConfirmDialog
        visible={isConfirming}
        title={T.CONFIRM_TITLE}
        message={T.CONFIRM_MESSAGE}
        confirmLabel={T.CONFIRM_LABEL}
        onConfirm={onConfirm}
        onCancel={() => setConfirming(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  content: {
    gap: spacing.s12,
    paddingHorizontal: spacing.s20,
    paddingVertical: spacing.s24,
  },
  heading: {...typography.authTitle, color: colors.textPrimary},
  prose: {...typography.prose, color: colors.textPrimary, flex: 1},
  point: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s10},
  note: {...typography.caption, color: colors.textSecondary},
});
