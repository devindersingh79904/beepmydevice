/**
 * Settings: account, the current WiFi network (FEAT-009), device management,
 * guests, notifications, about, logout. Each section is its own component.
 */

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
  NETWORK_STRINGS,
  NOTIFICATION_SETTINGS_STRINGS,
  SETTINGS_STRINGS as T,
  SETUP_STRINGS,
} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useDevices} from '@hooks/useDevices';
import {useErrors} from '@hooks/useErrors';
import {useNetworkRecord} from '@hooks/useNetworkRecord';
import {usePreferences} from '@hooks/usePreferences';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely, type RunSafely} from '@hooks/useRunSafely';
import {useToast} from '@hooks/useToast';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {borderWidth, colors, spacing, typography} from '@styles/theme';
import {APP_VERSION} from '@utils/constants';
import {getDeviceName, getDeviceTypeLabel} from '@utils/helpers';
import type {Device} from '@/types/device';

import {NetworkSection} from './settings/NetworkSection';

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Settings'>;

/** `onRemove` is absent for a non-admin: only the admin may remove a guest. */
function GuestRow({
  guest,
  onRemove,
}: {
  guest: Device;
  onRemove?: (deviceId: string) => void;
}): React.JSX.Element {
  return (
    <View style={styles.guestRow}>
      <Icon name="smartphone" />
      <View style={styles.guestText}>
        <Text style={styles.guestName}>{getDeviceName(guest)}</Text>
        <Text style={styles.guestType}>
          {getDeviceTypeLabel(guest.device_type)}
        </Text>
      </View>
      {onRemove === undefined ? null : (
        <Button
          label={T.REMOVE_GUEST}
          variant="ghost"
          size="card"
          onPress={() => onRemove(guest.device_id)}
        />
      )}
    </View>
  );
}

interface ClaimThisWifi {
  isOpen: boolean;
  /** Changes with each successful claim, so the network record reloads. */
  networkKey: string;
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
  const [claimCount, setClaimCount] = useState(0);
  const networkKey = useNetworkReloadKey(claimCount);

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
    setClaimCount(count => count + 1);
    await refresh();
  };

  return {
    isOpen,
    networkKey,
    open: (): void => setOpen(true),
    close: (): void => setOpen(false),
    confirm: (): void => runSafely(claim),
  };
}

/**
 * Changes whenever this phone may have moved to another network -- a claim,
 * a new device id, a change of role -- so the NETWORK rows load again.
 */
function useNetworkReloadKey(claimCount: number): string {
  const {deviceId, isNetworkAdmin} = useRegistration();
  return [claimCount, deviceId ?? '', String(isNetworkAdmin)].join('|');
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

type PreferenceKey =
  'notifications_enabled' | 'sound_enabled' | 'vibration_enabled';

function AccountSection({
  navigation,
}: {
  navigation: Navigation;
}): React.JSX.Element {
  const {user} = useAuth();
  const email = user?.email ?? T.SIGNED_IN;
  return (
    <>
      <SettingsSectionHeader>{T.ACCOUNT_SECTION}</SettingsSectionHeader>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={T.OPEN_PROFILE}
        onPress={() => navigation.navigate('Profile')}
        style={({pressed}) => [
          styles.accountRow,
          pressed ? styles.pressed : null,
        ]}>
        <Avatar name={email} size="large" />
        <View style={styles.accountText}>
          <Text style={styles.accountName}>{email}</Text>
          <Text style={styles.accountMeta}>{T.MANAGE_ACCOUNT}</Text>
        </View>
        <Icon name="chevron-right" color={colors.textDisabled} />
      </Pressable>
      <SettingsRow
        label={T.CHANGE_PASSWORD}
        icon="lock"
        onPress={() => navigation.navigate('Profile')}
      />
      <SettingsRow
        label={ACCOUNT_STRINGS.DELETE_ROW}
        subLabel={ACCOUNT_STRINGS.DELETE_ROW_SUB}
        icon="trash-2"
        onPress={() => navigation.navigate('DeleteAccount')}
      />
    </>
  );
}

interface DevicesSectionProps {
  navigation: Navigation;
  deviceCount: number;
  guestCount: number;
  /**
   * From the network record, as rename and guest removal are: Invite and
   * Manage guests are the admin's, and the API refuses them to a member.
   */
  isAdmin: boolean;
  onClaim: () => void;
  onManageGuests: () => void;
}

function DevicesSection({
  navigation,
  deviceCount,
  guestCount,
  isAdmin,
  onClaim,
  onManageGuests,
}: DevicesSectionProps): React.JSX.Element {
  return (
    <>
      <SettingsSectionHeader>{T.DEVICES_SECTION}</SettingsSectionHeader>
      <SettingsRow
        label={T.MANAGE_DEVICES}
        icon="smartphone"
        count={deviceCount}
        onPress={() => navigation.popTo('Dashboard')}
      />
      {isAdmin ? (
        <SettingsRow
          label={INVITE_STRINGS.SETTINGS_INVITE}
          subLabel={INVITE_STRINGS.SETTINGS_INVITE_SUB}
          icon="user-plus"
          onPress={() => navigation.navigate('Invite')}
        />
      ) : null}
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
        onPress={onClaim}
      />
      {isAdmin ? (
        <SettingsRow
          label={T.MANAGE_GUESTS}
          icon="user-plus"
          count={guestCount}
          onPress={onManageGuests}
        />
      ) : null}
      <SettingsRow
        label={HELP_STRINGS.REGISTER_ROW}
        icon="help-circle"
        onPress={() => navigation.navigate('Help', {topic: 'register'})}
      />
    </>
  );
}

interface GuestSectionProps {
  guests: Device[];
  /** Absent unless the network record says this account is its admin. */
  onRemove?: (deviceId: string) => void;
  onLayoutY: (y: number) => void;
}

function GuestSection({
  guests,
  onRemove,
  onLayoutY,
}: GuestSectionProps): React.JSX.Element {
  return (
    <>
      <View onLayout={event => onLayoutY(event.nativeEvent.layout.y)}>
        <SettingsSectionHeader>{T.GUESTS_SECTION}</SettingsSectionHeader>
      </View>
      {guests.length === 0 ? (
        <Text style={styles.emptyGuests}>{T.NO_GUESTS}</Text>
      ) : (
        guests.map(guest => (
          <GuestRow key={guest.device_id} guest={guest} onRemove={onRemove} />
        ))
      )}
    </>
  );
}

/**
 * One toggle handler for every preference: a refusal is already in the
 * banner; a failure nothing showed gets the same toast as Notification
 * settings, so a toggle never snaps back silently.
 */
function usePreferenceToggle(
  runSafely: RunSafely,
  showToast: ReturnType<typeof useToast>['showToast'],
): {
  preferences: ReturnType<typeof usePreferences>['preferences'];
  toggle: (key: PreferenceKey, value: boolean) => void;
} {
  const {preferences, setPreference} = usePreferences();
  const toggle = (key: PreferenceKey, value: boolean): void =>
    runSafely(async () => {
      if ((await setPreference(key, value)) === 'failed') {
        showToast('error', NOTIFICATION_SETTINGS_STRINGS.SAVE_FAILED);
      }
    });
  return {preferences, toggle};
}

interface NotificationSectionProps {
  navigation: Navigation;
  runSafely: RunSafely;
  showToast: ReturnType<typeof useToast>['showToast'];
}

function NotificationSection({
  navigation,
  runSafely,
  showToast,
}: NotificationSectionProps): React.JSX.Element {
  const {preferences, toggle} = usePreferenceToggle(runSafely, showToast);
  const {notificationStatus, fixNotifications} = useRegistration();
  // The server preference means nothing while the system blocks every alert.
  const isSystemOff =
    notificationStatus === 'denied' || notificationStatus === 'blocked';
  const turnOnInSystem = (): void => runSafely(fixNotifications);

  return (
    <>
      <SettingsSectionHeader>{T.NOTIFICATIONS_SECTION}</SettingsSectionHeader>
      <SettingsRow
        label={T.ALERT_BEHAVIOR}
        subLabel={T.ALERT_BEHAVIOR_SUB}
        icon="volume-2"
        onPress={() => navigation.navigate('NotificationSettings')}
      />
      <SettingsRow
        label={T.PUSH}
        subLabel={isSystemOff ? SETUP_STRINGS.SYSTEM_OFF_SUB : T.PUSH_SUB}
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
            accessibilityLabel={T.PUSH}
          />
        }
      />
      {preferences.notifications_enabled ? (
        <AlertKindRows preferences={preferences} toggle={toggle} />
      ) : null}
    </>
  );
}

function AlertKindRows({
  preferences,
  toggle,
}: ReturnType<typeof usePreferenceToggle>): React.JSX.Element {
  return (
    <>
      <SettingsRow
        label={T.SOUND}
        icon="volume-2"
        accessory={
          <Toggle
            value={preferences.sound_enabled}
            onValueChange={value => toggle('sound_enabled', value)}
            accessibilityLabel={T.SOUND_LABEL}
          />
        }
      />
      <SettingsRow
        label={T.VIBRATION}
        icon="vibrate"
        accessory={
          <Toggle
            value={preferences.vibration_enabled}
            onValueChange={value => toggle('vibration_enabled', value)}
            accessibilityLabel={T.VIBRATION_LABEL}
          />
        }
      />
    </>
  );
}

function AboutSection({
  navigation,
  onLogout,
}: {
  navigation: Navigation;
  onLogout: () => void;
}): React.JSX.Element {
  return (
    <>
      <SettingsSectionHeader>{T.APP_SECTION}</SettingsSectionHeader>
      <SettingsRow label={T.VERSION} value={APP_VERSION} />
      <SettingsSectionHeader>{T.ABOUT_SECTION}</SettingsSectionHeader>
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
          onPress={onLogout}
        />
      </View>
    </>
  );
}

function SettingsDialogs({
  logoutConfirm,
  claimWifi,
}: {
  logoutConfirm: ReturnType<typeof useLogoutConfirm>;
  claimWifi: ClaimThisWifi;
}): React.JSX.Element {
  return (
    <>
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
    </>
  );
}

/**
 * "Guest removed" only when it was (FE-013); a refusal is in the banner.
 * Undefined unless `isAdmin`: only the network's admin may remove a guest.
 */
function useRemoveGuest(
  runSafely: RunSafely,
  showToast: ReturnType<typeof useToast>['showToast'],
  isAdmin: boolean,
): ((deviceId: string) => void) | undefined {
  const {removeDevice} = useDevices();
  if (!isAdmin) {
    return undefined;
  }
  return (deviceId: string): void =>
    runSafely(async () => {
      if (await removeDevice(deviceId)) {
        showToast('success', T.GUEST_REMOVED);
      }
    });
}

/**
 * The way in to "Devices on your WiFi": only an admin's scans are listed, so
 * a known member gets none; unknown (an older API) still shows it.
 *
 * Deliberately gated on the registration's isNetworkAdmin, not on the network
 * record's isAdmin that gates rename and guest removal: it is the same flag
 * the Dashboard's Scan footer uses, so the scan and the list of what it found
 * appear and disappear together. A record-based gate would also hide the link
 * on an older API that cannot answer GET /networks/current, while the
 * registration flag stays null (unknown) there and the link stays.
 */
function useOpenDiscovered(navigation: Navigation): (() => void) | undefined {
  const {isNetworkAdmin} = useRegistration();
  return isNetworkAdmin === false
    ? undefined
    : (): void => navigation.navigate('Discovered');
}

export function SettingsScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {devices} = useDevices();
  const onOpenDiscovered = useOpenDiscovered(navigation);
  const {errors, clearErrors} = useErrors();
  const {toast, showToast, dismissToast} = useToast();
  const runSafely = useRunSafely();
  const claimWifi = useClaimThisWifi(showToast, runSafely);
  const logoutConfirm = useLogoutConfirm(runSafely);
  // One record serves the NETWORK rows, rename, invites and guest management.
  const record = useNetworkRecord(claimWifi.networkKey);
  const onRemoveGuest = useRemoveGuest(runSafely, showToast, record.isAdmin);
  // "Manage guests" scrolls to the guest list below it (R-008, FE-011).
  const scrollView = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const guestSectionY = useRef(0);
  const guests = devices.filter(device => device.is_guest);

  return (
    <Screen>
      <ScreenHeader title={T.TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <ScrollView ref={scrollView}>
          <AccountSection navigation={navigation} />
          <NetworkSection
            runSafely={runSafely}
            record={record}
            onRenamed={() => showToast('success', NETWORK_STRINGS.RENAMED)}
            onOpenDiscovered={onOpenDiscovered}
          />
          <DevicesSection
            navigation={navigation}
            deviceCount={devices.length}
            guestCount={guests.length}
            isAdmin={record.isAdmin}
            onClaim={claimWifi.open}
            onManageGuests={() =>
              scrollView.current?.scrollTo({y: guestSectionY.current})
            }
          />
          <GuestSection
            guests={guests}
            onRemove={onRemoveGuest}
            onLayoutY={y => {
              guestSectionY.current = y;
            }}
          />
          <NotificationSection
            navigation={navigation}
            runSafely={runSafely}
            showToast={showToast}
          />
          <AboutSection navigation={navigation} onLogout={logoutConfirm.open} />
        </ScrollView>
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
      <SettingsDialogs logoutConfirm={logoutConfirm} claimWifi={claimWifi} />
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
