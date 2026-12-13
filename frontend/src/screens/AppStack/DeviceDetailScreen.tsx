/**
 * Detail view for one device: OS version, last seen, battery, and -- for the
 * network's admin only -- the remove action.
 */

import React, {useState} from 'react';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

import {
  AlertModal,
  Button,
  ConfirmDialog,
  ErrorAlert,
  GuestBadge,
  Icon,
  Rule,
  Screen,
  ScreenHeader,
  SectionLabel,
  StatusBadge,
  Toast,
} from '@components/index';
import {
  ALERT_HISTORY_STRINGS,
  ALERT_OUTCOME_TOASTS,
  DEVICE_DETAIL_STRINGS as S,
} from '@/constants/strings';
import {useAlerts} from '@hooks/useAlerts';
import {useDeviceAlertHistory} from '@hooks/useDeviceAlertHistory';
import {useDevices} from '@hooks/useDevices';
import {useErrors} from '@hooks/useErrors';
import {useNetworkRecord} from '@hooks/useNetworkRecord';
import {useRunSafely} from '@hooks/useRunSafely';
import {useToast} from '@hooks/useToast';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {
  borderWidth,
  colors,
  radius,
  sizes,
  spacing,
  typography,
} from '@styles/theme';
import {BATTERY_FULL} from '@utils/constants';
import type {AlertLog, DeliveryStatus} from '@/types/device';
import {
  alertButtonLabel,
  deliveryFor,
  formatDate,
  formatRelativeTime,
  getBatteryColor,
  getDeviceIcon,
  getDeviceName,
  getDeviceTypeLabel,
  isAlertable,
} from '@utils/helpers';
import type {Device} from '@/types/device';

type Navigation = NativeStackNavigationProp<AppStackParamList, 'DeviceDetail'>;
type Route = RouteProp<AppStackParamList, 'DeviceDetail'>;

function BatteryBlock({device}: {device: Device}): React.JSX.Element {
  const level = device.battery_level;
  const color = getBatteryColor(level);

  return (
    <View>
      <SectionLabel>{S.BATTERY_SECTION}</SectionLabel>
      <Text style={styles.batteryValue}>
        {level === null ? S.BATTERY_NOT_REPORTED : S.batteryLevel(level)}
      </Text>
      {level === null ? null : (
        <View style={styles.batteryTrack}>
          <View
            style={[
              styles.batteryFill,
              {width: `${level}%`, backgroundColor: color},
            ]}
          />
        </View>
      )}
      <Text style={styles.caption}>
        {level === BATTERY_FULL ? S.FULLY_CHARGED : S.LAST_REPORTED}
      </Text>
    </View>
  );
}

/** Ink per outcome: only a failure takes the error colour. */
const HISTORY_INK: Record<DeliveryStatus, string> = {
  PENDING: colors.textTertiary,
  SENT: colors.textTertiary,
  RECEIVED: colors.textPrimary,
  SUPPRESSED: colors.textSecondary,
  FAILED: colors.errorText,
};

/** This device's own outcome for one alert: Received, Sent, off, or Failed. */
function AlertHistoryRow({
  alert,
  deviceId,
}: {
  alert: AlertLog;
  deviceId: string;
}): React.JSX.Element {
  const status = deliveryFor(alert, deviceId);
  return (
    <View style={styles.historyRow}>
      <Text style={styles.caption}>{formatRelativeTime(alert.created_at)}</Text>
      <Text style={[styles.historyOutcome, {color: HISTORY_INK[status]}]}>
        {ALERT_HISTORY_STRINGS[status]}
      </Text>
    </View>
  );
}

function AlertHistory({
  alerts,
  deviceId,
}: {
  alerts: AlertLog[];
  deviceId: string;
}): React.JSX.Element {
  return (
    <View>
      <Text style={styles.sectionTitle}>{S.HISTORY_TITLE}</Text>
      {alerts.length === 0 ? (
        <Text style={styles.bodyMuted}>{S.NO_HISTORY}</Text>
      ) : (
        alerts.map(alert => (
          <AlertHistoryRow
            key={alert.alert_id}
            alert={alert}
            deviceId={deviceId}
          />
        ))
      )}
    </View>
  );
}

function Identity({device}: {device: Device}): React.JSX.Element {
  const icon = getDeviceIcon(device.device_type);

  return (
    <View style={styles.identity}>
      <View style={styles.tile}>
        <Icon
          name={icon === 'monitor' ? 'monitor' : 'smartphone'}
          size={sizes.iconXl}
        />
      </View>
      <View style={styles.identityText}>
        <Text style={styles.name}>{getDeviceName(device)}</Text>
        <Text style={styles.bodyMuted}>
          {getDeviceTypeLabel(device.device_type)}
        </Text>
        <Text style={styles.caption}>
          {device.device_os_version ?? S.OS_UNKNOWN}
        </Text>
      </View>
    </View>
  );
}

function StatusBlock({
  device,
  networkName,
}: {
  device: Device;
  networkName: string | null;
}): React.JSX.Element {
  return (
    <View>
      <SectionLabel>{S.STATUS_SECTION}</SectionLabel>
      <View style={styles.badges}>
        <StatusBadge status={device.status} />
        <GuestBadge isGuest={device.is_guest} />
      </View>
      {device.is_guest ? (
        <Text style={styles.guestNote}>{S.GUEST_NOTE}</Text>
      ) : null}
      <Text style={styles.bodyMuted}>
        {S.connectedAt(networkName ?? S.UNKNOWN_NETWORK)}
      </Text>
      <Text style={styles.bodyMuted}>
        {S.lastSeen(formatRelativeTime(device.last_heartbeat))}
      </Text>
    </View>
  );
}

function MetaBlock({device}: {device: Device}): React.JSX.Element {
  return (
    <View style={styles.meta}>
      <Text style={styles.caption}>
        {S.registered(formatDate(device.created_at))}
      </Text>
      <Text style={styles.caption}>{S.deviceId(device.device_id)}</Text>
    </View>
  );
}

interface DetailBodyProps {
  device: Device;
  networkName: string | null;
  alerts: AlertLog[];
  /** Absent unless this account administers the network: only it may remove. */
  onRemove?: () => void;
}

/** Everything that scrolls: identity, status, battery, meta and history. */
function DetailBody({
  device,
  networkName,
  alerts,
  onRemove,
}: DetailBodyProps): React.JSX.Element {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Identity device={device} />
      <Rule />
      <StatusBlock device={device} networkName={networkName} />
      <Rule />
      <BatteryBlock device={device} />
      <Rule />
      <MetaBlock device={device} />
      <Rule />
      <AlertHistory alerts={alerts} deviceId={device.device_id} />
      {device.is_guest || onRemove === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onRemove}
          style={styles.remove}>
          <Text style={styles.removeLabel}>{S.REMOVE_DEVICE}</Text>
        </Pressable>
      )}
    </ScrollView>
  );
}

interface DetailFooterProps {
  device: Device;
  /** Absent unless this account administers the network: only it may remove. */
  onRemove?: () => void;
  onAlert: () => void;
}

/** Send alert, plus Remove guest for a guest (it has no inline remove). */
function DetailFooter({
  device,
  onRemove,
  onAlert,
}: DetailFooterProps): React.JSX.Element {
  return (
    <View style={styles.footer}>
      {device.is_guest && onRemove !== undefined ? (
        <Button
          label={S.REMOVE_GUEST}
          variant="outlineAccent"
          size="dialog"
          onPress={onRemove}
          style={styles.footerSecondary}
        />
      ) : null}
      <Button
        label={alertButtonLabel(device)}
        disabled={!isAlertable(device)}
        onPress={onAlert}
      />
    </View>
  );
}

interface RemoveDeviceDialogProps {
  isGuest: boolean;
  visible: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function RemoveDeviceDialog({
  isGuest,
  visible,
  onConfirm,
  onCancel,
}: RemoveDeviceDialogProps): React.JSX.Element {
  return (
    <ConfirmDialog
      visible={visible}
      title={isGuest ? S.REMOVE_GUEST_TITLE : S.REMOVE_DEVICE_TITLE}
      message={isGuest ? S.REMOVE_GUEST_MESSAGE : S.REMOVE_DEVICE_MESSAGE}
      confirmLabel={S.REMOVE_CONFIRM}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function MissingDevice({onBack}: {onBack: () => void}): React.JSX.Element {
  return (
    <Screen>
      <ScreenHeader title={S.FALLBACK_TITLE} onBack={onBack} />
      <Text style={styles.missing}>{S.MISSING}</Text>
    </Screen>
  );
}

interface DetailActions {
  isAlertOpen: boolean;
  setAlertOpen: (open: boolean) => void;
  isRemoveOpen: boolean;
  setRemoveOpen: (open: boolean) => void;
  onRemove: () => Promise<void>;
  onConfirmAlert: () => Promise<void>;
}

/** The two dialogs' state and what confirming each does. */
function useDetailActions(
  deviceId: string,
  goBack: () => void,
  refreshHistory: () => Promise<void>,
  showToast: ReturnType<typeof useToast>['showToast'],
): DetailActions {
  const {removeDevice} = useDevices();
  const {sendAlert} = useAlerts();
  const [isAlertOpen, setAlertOpen] = useState(false);
  const [isRemoveOpen, setRemoveOpen] = useState(false);

  const onRemove = async (): Promise<void> => {
    setRemoveOpen(false);
    // A refusal stays here, with the banner saying why.
    if (await removeDevice(deviceId)) {
      goBack();
    }
  };

  // The same outcome toast as the dashboard (FE-013).
  const onConfirmAlert = async (): Promise<void> => {
    // SUPPRESSED says notifications are off on that device (ALERT_006).
    const outcome = ALERT_OUTCOME_TOASTS[await sendAlert([deviceId])];
    setAlertOpen(false);
    showToast(outcome.tone, outcome.text);
    await refreshHistory();
  };

  return {
    isAlertOpen,
    setAlertOpen,
    isRemoveOpen,
    setRemoveOpen,
    onRemove,
    onConfirmAlert,
  };
}

export function DeviceDetailScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {params} = useRoute<Route>();
  const {devices, networkName} = useDevices();
  const {errors, clearErrors} = useErrors();
  const {isSending} = useAlerts();
  const {alerts, refresh} = useDeviceAlertHistory(params.deviceId);
  const {toast, showToast, dismissToast} = useToast();
  const runSafely = useRunSafely();
  // Remove is admin-only (the API's rule); hidden until the record says so.
  const {isAdmin} = useNetworkRecord();
  const actions = useDetailActions(
    params.deviceId,
    navigation.goBack,
    refresh,
    showToast,
  );

  const device = devices.find(item => item.device_id === params.deviceId);
  if (device === undefined) {
    return <MissingDevice onBack={navigation.goBack} />;
  }
  const openRemove = isAdmin
    ? (): void => actions.setRemoveOpen(true)
    : undefined;

  return (
    <Screen>
      <ScreenHeader title={getDeviceName(device)} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <DetailBody
          device={device}
          networkName={networkName}
          alerts={alerts}
          onRemove={openRemove}
        />
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
      <DetailFooter
        device={device}
        onRemove={openRemove}
        onAlert={() => actions.setAlertOpen(true)}
      />
      <AlertModal
        device={device}
        visible={actions.isAlertOpen}
        isSending={isSending}
        networkName={networkName ?? undefined}
        onConfirm={() => runSafely(actions.onConfirmAlert)}
        onCancel={() => actions.setAlertOpen(false)}
      />
      <RemoveDeviceDialog
        isGuest={device.is_guest}
        visible={actions.isRemoveOpen}
        onConfirm={() => runSafely(actions.onRemove)}
        onCancel={() => actions.setRemoveOpen(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  content: {padding: spacing.s16, gap: spacing.s16},
  missing: {
    ...typography.body,
    color: colors.textSecondary,
    padding: spacing.s16,
  },
  identity: {flexDirection: 'row', alignItems: 'center', gap: spacing.s16},
  tile: {
    width: sizes.deviceTile,
    height: sizes.deviceTile,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.neutral200,
    borderWidth: borderWidth.hairline,
    borderColor: colors.border,
    borderRadius: radius.none,
  },
  identityText: {flex: 1},
  name: {...typography.dialogTitle, color: colors.textPrimary},
  bodyMuted: {...typography.body, color: colors.textSecondary},
  caption: {...typography.caption, color: colors.textSecondary},
  badges: {flexDirection: 'row', alignItems: 'center', gap: spacing.s6},
  guestNote: {
    ...typography.small,
    color: colors.textSecondary,
    marginTop: spacing.s6,
    marginBottom: spacing.s6,
  },
  batteryValue: {...typography.cardTitle, color: colors.textPrimary},
  batteryTrack: {
    height: sizes.batteryBar,
    backgroundColor: colors.batteryTrack,
    marginTop: spacing.s8,
  },
  batteryFill: {height: sizes.batteryBar},
  meta: {gap: spacing.s2},
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.s10,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  historyOutcome: {...typography.smallStrong},
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.textPrimary,
    marginBottom: spacing.s8,
  },
  remove: {alignSelf: 'center', padding: spacing.s12, marginTop: spacing.s16},
  removeLabel: {...typography.bodyStrong, color: colors.primaryDarker},
  footer: {
    paddingHorizontal: spacing.s16,
    paddingTop: spacing.s12,
    paddingBottom: spacing.s16,
    borderTopWidth: borderWidth.rule,
    borderTopColor: colors.divider,
    backgroundColor: colors.background,
  },
  footerSecondary: {marginBottom: spacing.s8},
});
