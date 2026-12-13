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
import {ALERT_OUTCOME_TOASTS, DASHBOARD_STRINGS} from '@/constants/strings';
import {useAlerts} from '@hooks/useAlerts';
import {useAuth} from '@hooks/useAuth';
import {useDevices} from '@hooks/useDevices';
import {useErrors} from '@hooks/useErrors';
import {useNetworkScan} from '@hooks/useNetworkScan';
import {useRegistration} from '@hooks/useRegistration';
import {useRunSafely} from '@hooks/useRunSafely';
import {useSetupNotices} from '@hooks/useSetupNotices';
import {useToast} from '@hooks/useToast';
import {useWebSocket} from '@hooks/useWebSocket';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {colors, sizes, spacing, typography} from '@styles/theme';
import type {Device} from '@/types/device';

const SKELETON_KEYS = ['a', 'b', 'c'] as const;

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Dashboard'>;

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
  return (
    <View style={styles.summary}>
      <Icon name="wifi" size={sizes.iconSm} color={colors.primary} />
      <View>
        <Text style={styles.networkName}>
          {networkName ?? DASHBOARD_STRINGS.FINDING_NETWORK}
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

export function DashboardScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {user} = useAuth();
  const {devices, networkName, isLoading, isRefreshing, refresh} = useDevices();
  const {errors, clearErrors} = useErrors();
  const {isSending, sendAlert} = useAlerts();
  const {toast, showToast, dismissToast} = useToast();
  const {isConnected} = useWebSocket(true);
  const notices = useSetupNotices();

  const [target, setTarget] = useState<Device | null>(null);
  const {isScanning, scan} = useNetworkScan();
  // Only an admin's scan is accepted; unknown (an older API) still shows it.
  const {isNetworkAdmin} = useRegistration();
  const canScan = isNetworkAdmin !== false;
  const runSafely = useRunSafely();
  const onRefresh = (): void => runSafely(refresh);

  const onScan = async (): Promise<void> => {
    const found = await scan();
    if (found === null) {
      showToast('error', DASHBOARD_STRINGS.SCAN_FAILED);
      return;
    }
    showToast(
      'success',
      found === 1 ? 'Found 1 device' : `Found ${found} devices`,
    );
  };

  const onlineCount = devices.filter(
    device => device.status === 'ONLINE',
  ).length;

  const onSendAlert = (deviceId: string): void => {
    const device = devices.find(item => item.device_id === deviceId);
    if (device === undefined) {
      return;
    }
    setTarget(device);
  };

  const onConfirmAlert = async (): Promise<void> => {
    if (target === null) {
      return;
    }
    const outcome = ALERT_OUTCOME_TOASTS[await sendAlert([target.device_id])];
    setTarget(null);
    showToast(outcome.tone, outcome.text);
  };

  return (
    <Screen>
      <ScreenHeader
        leading={
          <NetworkSummary
            networkName={networkName}
            online={onlineCount}
            total={devices.length}
            isConnected={isConnected}
          />
        }
        trailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open settings"
            onPress={() => navigation.navigate('Settings')}>
            <Avatar name={user?.email ?? 'Account'} />
          </Pressable>
        }
      />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <PermissionNotices notices={notices} />
        {isLoading ? (
          <View style={styles.list}>
            {SKELETON_KEYS.map(key => (
              <SkeletonCard key={key} />
            ))}
          </View>
        ) : (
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
                title="No devices found"
                message="Make sure your devices are connected to the same WiFi network."
                actionLabel="Refresh"
                onAction={onRefresh}
              />
            }
            renderItem={({item}) => (
              <DeviceCard
                device={item}
                onPress={deviceId =>
                  navigation.navigate('DeviceDetail', {deviceId})
                }
                onSendAlert={onSendAlert}
              />
            )}
            ListFooterComponent={
              canScan ? (
                <View style={styles.scan}>
                  <Button
                    label={isScanning ? 'Scanning…' : 'Scan this WiFi'}
                    variant="secondary"
                    disabled={isScanning}
                    onPress={() => runSafely(onScan)}
                  />
                  <Text style={styles.scanNote}>
                    {DASHBOARD_STRINGS.SCAN_NOTE}
                  </Text>
                </View>
              ) : undefined
            }
          />
        )}
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
      <AlertModal
        device={target}
        visible={target !== null}
        isSending={isSending}
        networkName={networkName ?? undefined}
        onConfirm={() => runSafely(onConfirmAlert)}
        onCancel={() => setTarget(null)}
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
