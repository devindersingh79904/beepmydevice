/** Settings: account, current WiFi network, device management, logout. */

import React, {useRef, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

import {
  Avatar,
  Button,
  ConfirmDialog,
  ErrorAlert,
  Icon,
  Screen,
  ScreenHeader,
  SettingsRow,
  SettingsSectionHeader,
  Toast,
  Toggle,
} from '@components/index';
import {
  ACCOUNT_STRINGS,
  HELP_STRINGS,
  INVITE_STRINGS,
  LEGAL_STRINGS,
  LOGOUT_STRINGS,
  MEMBER_STRINGS,
  NOTIFICATION_SETTINGS_STRINGS,
  SETUP_STRINGS,
} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useDevices} from '@hooks/useDevices';
import {useErrors} from '@hooks/useErrors';
import {usePreferences} from '@hooks/usePreferences';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely, type RunSafely} from '@hooks/useRunSafely';
import {useToast} from '@hooks/useToast';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {borderWidth, colors, spacing, typography} from '@styles/theme';
import {APP_VERSION} from '@utils/constants';
import {getDeviceTypeLabel} from '@utils/helpers';
import type {Device} from '@/types/device';

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Settings'>;

function GuestRow({
  guest,
  onRemove,
}: {
  guest: Device;
  onRemove: (deviceId: string) => void;
}): React.JSX.Element {
  const name = guest.device_name ?? getDeviceTypeLabel(guest.device_type);

  return (
    <View style={styles.guestRow}>
      <Icon name="smartphone" />
      <View style={styles.guestText}>
        <Text style={styles.guestName}>{name}</Text>
        <Text style={styles.guestType}>
          {getDeviceTypeLabel(guest.device_type)}
        </Text>
      </View>
      <Button
        label="Remove"
        variant="ghost"
        size="card"
        onPress={() => onRemove(guest.device_id)}
      />
    </View>
  );
}

interface ClaimThisWifi {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  confirm: () => void;
}

/** "Use this WiFi as my network", behind a confirmation (D10). */
function useClaimThisWifi(
  showToast: ReturnType<typeof useToast>['showToast'],
  runSafely: RunSafely,
): ClaimThisWifi {
  const {claimThisWifi} = useRegistration();
  const {refresh} = useDevices();
  const [isOpen, setOpen] = useState(false);

  // Failures, API or not, reach the banner through runSafely.
  const claim = async (): Promise<void> => {
    setOpen(false);
    const outcome = await claimThisWifi();
    if (outcome.kind === 'no-wifi') {
      showToast('error', MEMBER_STRINGS.CLAIM_NO_WIFI);
      return;
    }
    const name = outcome.networkName ?? INVITE_STRINGS.MY_NETWORK_FALLBACK;
    showToast('success', MEMBER_STRINGS.claimed(name));
    await refresh();
  };

  return {
    isOpen,
    open: (): void => setOpen(true),
    close: (): void => setOpen(false),
    confirm: (): void => runSafely(claim),
  };
}

/** Logout behind its confirm, which cannot be sent twice (PLAY-028). */
function useLogoutConfirm(runSafely: RunSafely): {
  isOpen: boolean;
  isLoggingOut: boolean;
  open: () => void;
  close: () => void;
  confirm: () => void;
} {
  const {logout} = useAuth();
  const [isOpen, setOpen] = useState(false);
  const [isLoggingOut, setLoggingOut] = useState(false);
  // A ref as well as state: two taps in one frame both see the old state.
  const isSending = useRef(false);

  const confirm = (): void => {
    if (isSending.current) {
      return;
    }
    isSending.current = true;
    setLoggingOut(true);
    runSafely(async () => {
      try {
        await logout();
      } finally {
        isSending.current = false;
        setLoggingOut(false);
      }
    });
  };

  return {
    isOpen,
    isLoggingOut,
    open: (): void => setOpen(true),
    close: (): void => setOpen(false),
    confirm,
  };
}

export function SettingsScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {user} = useAuth();
  const {devices, removeDevice} = useDevices();
  const {errors, clearErrors} = useErrors();
  const {toast, showToast, dismissToast} = useToast();
  const runSafely = useRunSafely();
  const claimWifi = useClaimThisWifi(showToast, runSafely);
  const logoutConfirm = useLogoutConfirm(runSafely);

  const {preferences, setPreference} = usePreferences();
  const {notificationStatus, fixNotifications} = useRegistration();
  // "Manage guests" scrolls to the guest list below it (R-008, FE-011).
  const scrollView = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const guestSectionY = useRef(0);

  // The server preference means nothing while the system blocks every alert.
  const isSystemOff =
    notificationStatus === 'denied' || notificationStatus === 'blocked';
  const turnOnInSystem = (): void => runSafely(fixNotifications);
  const toggle = (
    key: 'notifications_enabled' | 'sound_enabled' | 'vibration_enabled',
    value: boolean,
  ): void =>
    // A refusal is already in the banner; a failure nothing showed gets the
    // same toast as Notification settings, so a toggle never snaps back silently.
    runSafely(async () => {
      if ((await setPreference(key, value)) === 'failed') {
        showToast('error', NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED);
      }
    });

  const guests = devices.filter(device => device.is_guest);
  const email = user?.email ?? 'Signed in';

  // "Guest removed" only when it was (FE-013); a refusal is in the banner.
  const onRemoveGuest = (deviceId: string): void =>
    runSafely(async () => {
      if (await removeDevice(deviceId)) {
        showToast('success', 'Guest removed');
      }
    });

  return (
    <Screen>
      <ScreenHeader title="Settings" onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <ScrollView ref={scrollView}>
          <SettingsSectionHeader>ACCOUNT</SettingsSectionHeader>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open profile"
            onPress={() => navigation.navigate('Profile')}
            style={({pressed}) => [
              styles.accountRow,
              pressed ? styles.pressed : null,
            ]}>
            <Avatar name={email} size="large" />
            <View style={styles.accountText}>
              <Text style={styles.accountName}>{email}</Text>
              <Text style={styles.accountMeta}>Manage your account</Text>
            </View>
            <Icon name="chevron-right" color={colors.textDisabled} />
          </Pressable>
          <SettingsRow
            label="Change password"
            icon="lock"
            onPress={() => navigation.navigate('Profile')}
          />
          <SettingsRow
            label={ACCOUNT_STRINGS.DELETE_ROW}
            subLabel={ACCOUNT_STRINGS.DELETE_ROW_SUB}
            icon="trash-2"
            onPress={() => navigation.navigate('DeleteAccount')}
          />

          <SettingsSectionHeader>DEVICES</SettingsSectionHeader>
          <SettingsRow
            label="Manage devices"
            icon="smartphone"
            count={devices.length}
            onPress={() => navigation.popTo('Dashboard')}
          />
          <SettingsRow
            label={INVITE_STRINGS.SETTINGS_INVITE}
            subLabel={INVITE_STRINGS.SETTINGS_INVITE_SUB}
            icon="user-plus"
            onPress={() => navigation.navigate('Invite')}
          />
          <SettingsRow
            label={INVITE_STRINGS.SETTINGS_JOIN}
            subLabel={INVITE_STRINGS.SETTINGS_JOIN_SUB}
            icon="wifi"
            onPress={() => navigation.navigate('JoinNetwork')}
          />
          <SettingsRow
            label={MEMBER_STRINGS.SETTINGS_MEMBERS}
            subLabel={MEMBER_STRINGS.SETTINGS_MEMBERS_SUB}
            icon="users"
            onPress={() => navigation.navigate('Members')}
          />
          <SettingsRow
            label={MEMBER_STRINGS.SETTINGS_CLAIM}
            subLabel={MEMBER_STRINGS.SETTINGS_CLAIM_SUB}
            icon="home"
            onPress={claimWifi.open}
          />
          <SettingsRow
            label="Manage guests"
            icon="user-plus"
            count={guests.length}
            onPress={() =>
              scrollView.current?.scrollTo({y: guestSectionY.current})
            }
          />
          <SettingsRow
            label={HELP_STRINGS.REGISTER_ROW}
            icon="help-circle"
            onPress={() => navigation.navigate('Help', {topic: 'register'})}
          />

          <View
            onLayout={event => {
              guestSectionY.current = event.nativeEvent.layout.y;
            }}>
            <SettingsSectionHeader>GUEST MANAGEMENT</SettingsSectionHeader>
          </View>
          {guests.length === 0 ? (
            <Text style={styles.emptyGuests}>
              No guest devices on this network
            </Text>
          ) : (
            guests.map(guest => (
              <GuestRow
                key={guest.device_id}
                guest={guest}
                onRemove={onRemoveGuest}
              />
            ))
          )}

          <SettingsSectionHeader>NOTIFICATIONS</SettingsSectionHeader>
          <SettingsRow
            label="Alert behavior"
            subLabel="Whether alerts sound through silent mode"
            icon="volume-2"
            onPress={() => navigation.navigate('NotificationSettings')}
          />
          <SettingsRow
            label="Push notifications"
            subLabel={
              isSystemOff
                ? SETUP_STRINGS.SYSTEM_OFF_SUB
                : 'Receive alerts when devices are found'
            }
            icon="bell"
            onPress={isSystemOff ? turnOnInSystem : undefined}
            accessory={
              <Toggle
                value={!isSystemOff && preferences.notifications_enabled}
                onValueChange={value =>
                  isSystemOff
                    ? turnOnInSystem()
                    : toggle('notifications_enabled', value)
                }
                accessibilityLabel="Push notifications"
              />
            }
          />
          {preferences.notifications_enabled ? (
            <>
              <SettingsRow
                label="Sound"
                icon="volume-2"
                accessory={
                  <Toggle
                    value={preferences.sound_enabled}
                    onValueChange={value => toggle('sound_enabled', value)}
                    accessibilityLabel="Alert sound"
                  />
                }
              />
              <SettingsRow
                label="Vibration"
                icon="vibrate"
                accessory={
                  <Toggle
                    value={preferences.vibration_enabled}
                    onValueChange={value => toggle('vibration_enabled', value)}
                    accessibilityLabel="Alert vibration"
                  />
                }
              />
            </>
          ) : null}

          <SettingsSectionHeader>APP</SettingsSectionHeader>
          <SettingsRow label="Version" value={APP_VERSION} />

          <SettingsSectionHeader>ABOUT</SettingsSectionHeader>
          <SettingsRow
            label={LEGAL_STRINGS.TERMS_ROW}
            onPress={() => navigation.navigate('Legal', {document: 'terms'})}
          />
          <SettingsRow
            label={LEGAL_STRINGS.PRIVACY_ROW}
            onPress={() => navigation.navigate('Legal', {document: 'privacy'})}
          />

          <View style={styles.logout}>
            <Button
              label={LOGOUT_STRINGS.BUTTON}
              variant="outlineAccent"
              alignStart
              onPress={logoutConfirm.open}
            />
          </View>
        </ScrollView>
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>

      <ConfirmDialog
        visible={logoutConfirm.isOpen}
        title={LOGOUT_STRINGS.TITLE}
        message={LOGOUT_STRINGS.MESSAGE}
        confirmLabel={LOGOUT_STRINGS.CONFIRM}
        isBusy={logoutConfirm.isLoggingOut}
        onConfirm={logoutConfirm.confirm}
        onCancel={logoutConfirm.close}
      />
      <ConfirmDialog
        visible={claimWifi.isOpen}
        title={MEMBER_STRINGS.CLAIM_TITLE}
        message={MEMBER_STRINGS.CLAIM_MESSAGE}
        confirmLabel={MEMBER_STRINGS.CLAIM_CONFIRM}
        onConfirm={claimWifi.confirm}
        onCancel={claimWifi.close}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s12,
    backgroundColor: colors.background,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  pressed: {backgroundColor: colors.neutral100},
  accountText: {flex: 1},
  accountName: {...typography.listTitle, color: colors.textPrimary},
  accountMeta: {...typography.small, color: colors.textSecondary},
  emptyGuests: {
    ...typography.body,
    color: colors.textSecondary,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s14,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  guestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s10,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  guestText: {flex: 1},
  guestName: {...typography.bodyLarge, color: colors.textPrimary},
  guestType: {...typography.caption, color: colors.textSecondary},
  logout: {
    paddingHorizontal: spacing.s16,
    paddingTop: spacing.s24,
    paddingBottom: spacing.s32,
  },
});
