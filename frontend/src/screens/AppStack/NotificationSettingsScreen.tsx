/**
 * Whether an alert sounds on a silenced phone, and what else keeps alerts
 * ringing. The preference uses an explicit Save, unlike other settings: it
 * travels in every alert push and picks the Android notification channel.
 */

import React, {useEffect, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  Checkbox,
  ErrorAlert,
  Screen,
  ScreenHeader,
  SettingsRow,
  SettingsSectionHeader,
  Toast,
} from '@components/index';
import {
  HELP_STRINGS,
  NOTIFICATION_SETTINGS_STRINGS as N,
  SETUP_STRINGS,
} from '@/constants/strings';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import {usePreferences} from '@hooks/usePreferences';
import type {DeliveryChecks} from '@services/notification';
import {useRegistration} from '@hooks/useRegistration';
import {useToast} from '@hooks/useToast';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {borderWidth, colors, spacing, typography} from '@styles/theme';

type Navigation = NativeStackNavigationProp<
  AppStackParamList,
  'NotificationSettings'
>;

interface SilentDraft {
  alertOnSilent: boolean;
  isDirty: boolean;
  isSaving: boolean;
  isLoading: boolean;
  onToggle: (value: boolean) => void;
  onSave: () => Promise<void>;
}

/** The "Alert even on silent mode" edit, held until Save. */
function useSilentDraft(
  showToast: ReturnType<typeof useToast>['showToast'],
): SilentDraft {
  const {preferences, isLoading, setPreference} = usePreferences();
  const [alertOnSilent, setAlertOnSilent] = useState(
    preferences.alert_on_silent,
  );
  const [isDirty, setDirty] = useState(false);
  const [isSaving, setSaving] = useState(false);

  // Adopt the late-loading stored value, unless the user has already edited.
  useEffect(() => {
    if (!isDirty) {
      setAlertOnSilent(preferences.alert_on_silent);
    }
  }, [preferences.alert_on_silent, isDirty]);

  const onToggle = (value: boolean): void => {
    setAlertOnSilent(value);
    setDirty(true);
  };

  // "Saved" only for what the server saved; a refusal keeps the edit, so
  // Save can be tried again (PLAY-024). A refusal whose errors are already in
  // the banner gets no toast as well: one failure, said once.
  const onSave = async (): Promise<void> => {
    setSaving(true);
    try {
      const outcome = await setPreference('alert_on_silent', alertOnSilent);
      if (outcome === 'saved') {
        setDirty(false);
        showToast('success', N.SAVED);
      } else if (outcome === 'failed') {
        showToast('error', N.SAVE_FAILED);
      }
    } finally {
      setSaving(false);
    }
  };

  return {alertOnSilent, isDirty, isSaving, isLoading, onToggle, onSave};
}

function SystemNotificationsRow({
  isSystemOn,
  onFix,
}: {
  isSystemOn: boolean;
  onFix: () => void;
}): React.JSX.Element {
  return (
    <SettingsRow
      label={SETUP_STRINGS.SYSTEM_NOTIFICATIONS}
      subLabel={isSystemOn ? undefined : SETUP_STRINGS.SYSTEM_OFF_SUB}
      value={isSystemOn ? SETUP_STRINGS.SYSTEM_ON : SETUP_STRINGS.SYSTEM_OFF}
      icon="bell"
      onPress={isSystemOn ? undefined : onFix}
    />
  );
}

function AlertBehaviorSection({
  draft,
  onSave,
}: {
  draft: SilentDraft;
  onSave: () => void;
}): React.JSX.Element {
  const {alertOnSilent, isDirty, isSaving, isLoading, onToggle} = draft;
  return (
    <>
      <SettingsSectionHeader>{N.SECTION_BEHAVIOR}</SettingsSectionHeader>
      <SettingsRow
        label={N.ON_SILENT_LABEL}
        subLabel={N.ON_SILENT_SUB}
        onPress={() => onToggle(!alertOnSilent)}
        accessory={
          <Checkbox
            checked={alertOnSilent}
            onChange={onToggle}
            accessibilityLabel={N.ON_SILENT_LABEL}
          />
        }
      />
      {alertOnSilent ? (
        <View style={styles.info}>
          <Text style={styles.infoText}>{N.ON_SILENT_INFO}</Text>
        </View>
      ) : null}
      <View style={styles.save}>
        <Button
          label={isSaving ? N.SAVING : N.SAVE}
          variant="primary"
          onPress={onSave}
          disabled={!isDirty || isSaving || isLoading}
        />
      </View>
    </>
  );
}

export function NotificationSettingsScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {errors, clearErrors} = useErrors();
  const {toast, showToast, dismissToast} = useToast();
  const runSafely = useRunSafely();
  const {
    notificationStatus,
    fixNotifications,
    deliveryChecks,
    fixPausing,
    allowDnd,
  } = useRegistration();
  const draft = useSilentDraft(showToast);

  return (
    <Screen>
      <ScreenHeader title={N.TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <ScrollView contentContainerStyle={styles.scroll}>
          <SystemNotificationsRow
            isSystemOn={notificationStatus === 'granted'}
            onFix={() => runSafely(fixNotifications)}
          />
          {deliveryChecks !== null ? (
            <DeliveryRows
              checks={deliveryChecks}
              showDnd={draft.alertOnSilent}
              onFixPausing={() => runSafely(fixPausing)}
              onAllowDnd={() => runSafely(allowDnd)}
              onOpenBatteryHelp={() =>
                navigation.navigate('Help', {topic: 'battery'})
              }
            />
          ) : null}
          <AlertBehaviorSection
            draft={draft}
            onSave={() => runSafely(draft.onSave)}
          />
        </ScrollView>
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
    </Screen>
  );
}

interface DeliveryRowsProps {
  checks: DeliveryChecks;
  /** Do Not Disturb matters only to alerts that ring through silent mode. */
  showDnd: boolean;
  onFixPausing: () => void;
  onAllowDnd: () => void;
  /** The maker-specific battery advice (PLAY-039). */
  onOpenBatteryHelp: () => void;
}

/**
 * Explain, open the setting, recheck on return (useAppActive): the same loop
 * as the notification permission, for app pausing (REL-014) and Do Not
 * Disturb access (REL-013). Neither is ever requested silently.
 */
function DeliveryRows({
  checks,
  showDnd,
  onFixPausing,
  onAllowDnd,
  onOpenBatteryHelp,
}: DeliveryRowsProps): React.JSX.Element {
  const isPausable = checks.mayBePausedWhenUnused;
  return (
    <>
      <SettingsSectionHeader>{N.SECTION_DELIVERY}</SettingsSectionHeader>
      <SettingsRow
        label={SETUP_STRINGS.HIBERNATION_ROW}
        subLabel={isPausable ? SETUP_STRINGS.HIBERNATION_OFF_SUB : undefined}
        value={
          isPausable
            ? SETUP_STRINGS.HIBERNATION_OFF
            : SETUP_STRINGS.HIBERNATION_ON
        }
        icon="shield"
        onPress={isPausable ? onFixPausing : undefined}
      />
      {showDnd ? (
        <SettingsRow
          label={SETUP_STRINGS.DND_ROW}
          subLabel={checks.hasDndAccess ? undefined : SETUP_STRINGS.DND_EXPLAIN}
          value={
            checks.hasDndAccess
              ? SETUP_STRINGS.DND_ALLOWED
              : SETUP_STRINGS.DND_NOT_ALLOWED
          }
          icon="moon"
          onPress={checks.hasDndAccess ? undefined : onAllowDnd}
        />
      ) : null}
      <SettingsRow
        label={HELP_STRINGS.BATTERY_ROW}
        subLabel={HELP_STRINGS.BATTERY_ROW_SUB}
        icon="battery"
        onPress={onOpenBatteryHelp}
      />
    </>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  scroll: {flexGrow: 1},
  info: {
    marginHorizontal: spacing.s16,
    marginTop: spacing.s16,
    padding: spacing.s12,
    backgroundColor: colors.accent100,
    borderLeftWidth: borderWidth.accentBar,
    borderLeftColor: colors.primary,
  },
  infoText: {...typography.body, color: colors.accent900},
  save: {
    marginTop: 'auto',
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s16,
  },
});
