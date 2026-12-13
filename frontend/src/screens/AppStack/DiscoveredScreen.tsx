/**
 * "Devices on your WiFi" (FEAT-007): what this network's scans found -- TVs,
 * printers, speakers. A discovered device is not a `Device`: it has no app,
 * so each row offers Ignore and never Send alert. The note says discovery is
 * partial, because it is.
 */

import React from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {FlatList, RefreshControl, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  EmptyState,
  ErrorAlert,
  Icon,
  Screen,
  ScreenHeader,
  SkeletonCard,
} from '@components/index';
import {DISCOVERED_STRINGS as S} from '@/constants/strings';
import {useDiscovered} from '@hooks/useDiscovered';
import {useErrors} from '@hooks/useErrors';
import {useRunSafely} from '@hooks/useRunSafely';
import type {AppStackParamList} from '@/navigation/AppNavigator';
import {borderWidth, colors, sizes, spacing, typography} from '@styles/theme';
import type {DiscoveredDevice} from '@/types/device';
import {formatRelativeTime} from '@utils/helpers';

type Navigation = NativeStackNavigationProp<AppStackParamList, 'Discovered'>;

interface DiscoveredRowProps {
  item: DiscoveredDevice;
  onIgnore: (discoveredId: string) => void;
}

/** One thing the scan saw. Ignore only: it cannot ring. */
function DiscoveredRow({
  item,
  onIgnore,
}: DiscoveredRowProps): React.JSX.Element {
  const name = item.device_name ?? S.UNNAMED;
  return (
    <View style={styles.row}>
      <Icon name="tv" color={colors.textSecondary} />
      <View style={styles.rowText}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {item.device_type !== null ? (
          <Text style={styles.meta}>{item.device_type}</Text>
        ) : null}
        <Text style={styles.meta}>
          {S.detail(item.ip_address, S.VIA[item.discovered_via])}
        </Text>
        <Text style={styles.meta}>
          {S.lastSeen(formatRelativeTime(item.last_seen))}
        </Text>
      </View>
      <Button
        label={S.IGNORE}
        variant="ghost"
        size="card"
        accessibilityLabel={S.ignoreLabel(name)}
        onPress={() => onIgnore(item.discovered_id)}
      />
    </View>
  );
}

function Loading(): React.JSX.Element {
  return (
    <View style={styles.loading}>
      <SkeletonCard />
    </View>
  );
}

export function DiscoveredScreen(): React.JSX.Element {
  const navigation = useNavigation<Navigation>();
  const {discovered, isLoading, isRefreshing, refresh, ignore} =
    useDiscovered();
  const {errors, clearErrors} = useErrors();
  const runSafely = useRunSafely();
  const onRefresh = (): void => runSafely(refresh);

  return (
    <Screen>
      <ScreenHeader title={S.TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        {isLoading ? (
          <Loading />
        ) : (
          <FlatList
            data={discovered}
            keyExtractor={item => item.discovered_id}
            contentContainerStyle={
              discovered.length === 0 ? styles.emptyList : undefined
            }
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={onRefresh}
                tintColor={colors.primary}
              />
            }
            ListHeaderComponent={<Text style={styles.note}>{S.NOTE}</Text>}
            ListEmptyComponent={
              <EmptyState
                icon="wifi"
                title={S.EMPTY_TITLE}
                message={S.EMPTY_MESSAGE}
                actionLabel={S.REFRESH}
                onAction={onRefresh}
              />
            }
            renderItem={({item}) => (
              <DiscoveredRow
                item={item}
                onIgnore={id => runSafely(() => ignore(id))}
              />
            )}
          />
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  loading: {padding: spacing.s16},
  emptyList: {flexGrow: 1},
  note: {
    ...typography.caption,
    color: colors.textSecondary,
    padding: spacing.s16,
    borderBottomWidth: borderWidth.rule,
    borderBottomColor: colors.divider,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    minHeight: sizes.inputHeight,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s10,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  rowText: {flex: 1},
  name: {...typography.listTitle, color: colors.textPrimary},
  meta: {...typography.caption, color: colors.textSecondary},
});
