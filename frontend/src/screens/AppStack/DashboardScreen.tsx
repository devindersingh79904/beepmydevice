/** Dashboard: every device on the current WiFi, with live status and alerts. */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  AlertModal,
  Avatar,
  Button,
  DeviceCard,
  EmptyState,
  ErrorAlert,
  Icon,
  PermissionNotices,
  Screen,
  ScreenHeader,
  SkeletonCard,
  Toast,
} from '@components/index';
import {
  ALERT_OUTCOME_TOASTS,
  DASHBOARD_STRINGS,
  DISCOVERED_STRINGS,
  OFFLINE_STRINGS,
} from '@/constants/strings';
import {useAlerts} from '@hooks/useAlerts';
import {useAuth} from '@hooks/useAuth';
import {useDevices} from '@hooks/useDevices';
import {useErrors} from '@hooks/useErrors';
import {useIsOnline} from '@hooks/useIsOnline';
import {useNetworkScan} from '@hooks/useNetworkScan';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely} from '@hooks/useRunSafely';
import {useSetupNotices} from '@hooks/useSetupNotices';
import {useToast} from '@hooks/useToast';
import {useWebSocket} from '@hooks/useWebSocket';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {colors, sizes, spacing, typography} from '@styles/theme';
import type {Device} from '@/types/device';
import {isAlertable} from '@utils/helpers';

const SKELETON_KEYS = ['a', 'b', 'c'] as const;

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Dashboard'>;

/**
 * The header's network line. Offline it says so, as the banner does, rather
 * than naming the network the phone was last on: it may have left it.
 */
function networkLine(networkName: string | null, isOnline: boolean): string {
  if (!isOnline) {
    return OFFLINE_STRINGS.TITLE;
  }
  return networkName ?? DASHBOARD_STRINGS.FINDING_NETWORK;
}

function NetworkSummary({
  networkName,
  online,
  total,
  isConnected,
}: {
  networkName: string | null;
  online: number;
  total: number;
  isConnected: boolean;
}): React.JSX.Element {
  const isOnline = useIsOnline();
  return (
    <View style={styles.summary}>
      <Icon
        name={isOnline ? 'wifi' : 'wifi-off'}
        size={sizes.iconSm}
        color={colors.primary}
      />
      <View>
        <Text style={styles.networkName}>
          {networkLine(networkName, isOnline)}
        </Text>
        {/* A dropped socket is routine, so it is a status, not an error. */}
        <Text style={styles.deviceCount}>
          {DASHBOARD_STRINGS.onlineCount(online, total)}
          {isConnected ? '' : ` · ${DASHBOARD_STRINGS.RECONNECTING}`}
        </Text>
      </View>
    </View>
  );
}

type ShowToast = ReturnType<typeof useToast>['showToast'];

/** Scan this WiFi, say how many were found, and link to the list (FEAT-007). */
function ScanFooter({
  showToast,
  onOpenDiscovered,
}: {
  showToast: ShowToast;
  onOpenDiscovered: () => void;
}): React.JSX.Element {
  const {isScanning, scan} = useNetworkScan();
  const runSafely = useRunSafely();

  const onScan = async (): Promise<void> => {
    const found = await scan();
    if (found === null) {
      showToast('error', DASHBOARD_STRINGS.SCAN_FAILED);
      return;
    }
    showToast('success', DASHBOARD_STRINGS.found(found));
  };

  return (
    <View style={styles.scan}>
      <Button
        label={isScanning ? DASHBOARD_STRINGS.SCANNING : DASHBOARD_STRINGS.SCAN}
        variant="secondary"
        disabled={isScanning}
        onPress={() => runSafely(onScan)}
      />
      <Button
        label={DISCOVERED_STRINGS.DASHBOARD_LINK}
        variant="ghost"
        onPress={onOpenDiscovered}
      />
      <Text style={styles.scanNote}>{DASHBOARD_STRINGS.SCAN_NOTE}</Text>
    </View>
  );
}

interface DashboardAlert {
  target: Device | null;
  alertableIds: string[];
  open: (deviceId: string) => void;
  close: () => void;
  confirm: () => Promise<void>;
  alertAll: () => Promise<void>;
}

/** The device being confirmed for an alert, and sending it. */
function useDashboardAlert(
  devices: Device[],
  showToast: ShowToast,
): DashboardAlert {
  const {sendAlert} = useAlerts();
  const [target, setTarget] = useState<Device | null>(null);
  const alertableIds = devices
    .filter(isAlertable)
    .map(device => device.device_id);

  const open = (deviceId: string): void => {
    const device = devices.find(item => item.device_id === deviceId);
    if (device !== undefined) {
      setTarget(device);
    }
  };

  const confirm = async (): Promise<void> => {
    if (target === null) {
      return;
    }
    const outcome = ALERT_OUTCOME_TOASTS[await sendAlert([target.device_id])];
    setTarget(null);
    showToast(outcome.tone, outcome.text);
  };

  const alertAll = async (): Promise<void> => {
    if (alertableIds.length === 0) {
      return;
    }
    const result = await sendAlert(alertableIds);
    const outcome =
      result === 'sent'
        ? {tone: 'success' as const, text: DASHBOARD_STRINGS.ALERT_ALL_SENT}
        : ALERT_OUTCOME_TOASTS[result];
    showToast(outcome.tone, outcome.text);
  };

  return {
    target,
    alertableIds,
    open,
    close: () => setTarget(null),
    confirm,
    alertAll,
  };
}

function DashboardHeader({
  navigation,
}: {
  navigation: Navigation;
}): React.JSX.Element {
  const {user} = useAuth();
  const {devices, networkName} = useDevices();
  const {isConnected} = useWebSocket(true);
  const online = devices.filter(device => device.status === 'ONLINE').length;

  return (
    <ScreenHeader
      leading={
        <NetworkSummary
          networkName={networkName}
          online={online}
          total={devices.length}
          isConnected={isConnected}
        />
      }
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={DASHBOARD_STRINGS.OPEN_SETTINGS}
          onPress={() => navigation.navigate('Settings')}>
          <Avatar name={user?.email ?? DASHBOARD_STRINGS.AVATAR_FALLBACK} />
        </Pressable>
      }
    />
  );
}

interface DeviceListProps {
  navigation: Navigation;
  onSendAlert: (deviceId: string) => void;
  header: React.ReactElement | undefined;
  footer: React.ReactElement | undefined;
}

function DeviceList({
  navigation,
  onSendAlert,
  header,
  footer,
}: DeviceListProps): React.JSX.Element {
  const {devices, isLoading, isRefreshing, refresh} = useDevices();
  const runSafely = useRunSafely();
  const onRefresh = (): void => runSafely(refresh);

  if (isLoading) {
    return (
      <View style={styles.list}>
        {SKELETON_KEYS.map(key => (
          <SkeletonCard key={key} />
        ))}
      </View>
    );
  }
  return (
    <FlatList
      data={devices}
      keyExtractor={device => device.device_id}
      contentContainerStyle={
        devices.length === 0 ? styles.emptyList : styles.list
      }
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={onRefresh}
          tintColor={colors.primary}
        />
      }
      ListEmptyComponent={
        <EmptyState
          icon="smartphone"
          title={DASHBOARD_STRINGS.EMPTY_TITLE}
          message={DASHBOARD_STRINGS.EMPTY_MESSAGE}
          actionLabel={DASHBOARD_STRINGS.REFRESH}
          onAction={onRefresh}
        />
      }
      renderItem={({item}) => (
        <DeviceCard
          device={item}
          onPress={deviceId => navigation.navigate('DeviceDetail', {deviceId})}
          onSendAlert={onSendAlert}
        />
      )}
      ListHeaderComponent={header}
      ListFooterComponent={footer}
    />
  );
}

export function DashboardScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {devices, networkName} = useDevices();
  const {errors, clearErrors} = useErrors();
  const {isSending} = useAlerts();
  const {toast, showToast, dismissToast} = useToast();
  const notices = useSetupNotices();
  const alert = useDashboardAlert(devices, showToast);
  // Only an admin's scan is accepted; unknown (an older API) still shows it.
  const {isNetworkAdmin} = useRegistration();
  const runSafely = useRunSafely();

  return (
    <Screen>
      <DashboardHeader navigation={navigation} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <PermissionNotices notices={notices} />
        <DeviceList
          navigation={navigation}
          onSendAlert={alert.open}
          header={
            devices.length === 0 ? undefined : (
              <Button
                label={DASHBOARD_STRINGS.ALERT_ALL}
                variant="primary"
                disabled={isSending || alert.alertableIds.length === 0}
                onPress={() => runSafely(alert.alertAll)}
              />
            )
          }
          footer={
            isNetworkAdmin === false ? undefined : (
              <ScanFooter
                showToast={showToast}
                onOpenDiscovered={() => navigation.navigate('Discovered')}
              />
            )
          }
        />
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
      <AlertModal
        device={alert.target}
        visible={alert.target !== null}
        isSending={isSending}
        networkName={networkName ?? undefined}
        onConfirm={() => runSafely(alert.confirm)}
        onCancel={alert.close}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  summary: {flexDirection: 'row', alignItems: 'center', gap: spacing.s8},
  networkName: {...typography.smallStrong, color: colors.textPrimary},
  deviceCount: {...typography.micro, color: colors.textSecondary},
  body: {flex: 1},
  list: {padding: spacing.s16, gap: spacing.s12},
  emptyList: {flexGrow: 1},
  scan: {paddingTop: spacing.s12, gap: spacing.s8},
  scanNote: {...typography.caption, color: colors.textSecondary},
});
