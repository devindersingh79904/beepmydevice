/**
 * Invite someone into this network. Joining a network you do not administer
 * takes a code from its admin; being on the same WiFi is not enough.
 */

import React from 'react';
import {useNavigation} from '@react-navigation/native';
import {ScrollView, Share, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ErrorAlert,
  Screen,
  ScreenHeader,
  SettingsSectionHeader,
} from '@components/index';
import {INVITE_STRINGS as T} from '@/constants/strings';
import {useErrors} from '@hooks/useErrors';
import {useInvites} from '@hooks/useInvites';
import {borderWidth, colors, spacing, typography} from '@styles/theme';
import {formatClockTime} from '@utils/helpers';
import {getLogger} from '@utils/logger';
import type {InviteCreated} from '@/types/network';

const logger = getLogger('invite-screen');

function LatestCode({invite}: {invite: InviteCreated}): React.JSX.Element {
  const onShare = async (): Promise<void> => {
    try {
      await Share.share({
        message: T.shareMessage(
          invite.network_name ?? T.MY_NETWORK_FALLBACK,
          invite.code,
        ),
      });
    } catch (error) {
      logger.warn('Could not open the share sheet');
    }
  };

  return (
    <View style={styles.codeBox} testID="invite-latest">
      <Text style={styles.codeLabel}>{T.LATEST_LABEL}</Text>
      <Text style={styles.code} selectable accessibilityLabel={T.CODE_LABEL}>
        {invite.code}
      </Text>
      <Text style={styles.meta}>
        {T.latestMeta(formatClockTime(invite.expires_at))}
      </Text>
      <Button
        label={T.SHARE_BUTTON}
        variant="secondary"
        onPress={() => {
          onShare().catch(() => undefined);
        }}
      />
    </View>
  );
}

export function InviteScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {errors, clearErrors} = useErrors();
  const {invites, latest, isCreating, create, revoke} = useInvites();

  return (
    <Screen edges={['top']}>
      <ScreenHeader title={T.INVITE_TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <ScrollView>
          <View style={styles.intro}>
            <Text style={styles.text}>{T.INVITE_INTRO}</Text>
            <Button
              label={T.CREATE_BUTTON}
              onPress={() => {
                create().catch(() => undefined);
              }}
              isLoading={isCreating}
            />
          </View>
          {latest !== null ? <LatestCode invite={latest} /> : null}

          <SettingsSectionHeader>{T.OPEN_SECTION}</SettingsSectionHeader>
          {invites.length === 0 ? (
            <Text style={styles.empty}>{T.NO_OPEN}</Text>
          ) : (
            invites.map(invite => (
              <View key={invite.invite_id} style={styles.row}>
                <Text style={styles.rowText}>
                  {T.expiresAt(formatClockTime(invite.expires_at))}
                </Text>
                <Button
                  label={T.REVOKE_BUTTON}
                  variant="ghost"
                  size="card"
                  onPress={() => {
                    revoke(invite.invite_id).catch(() => undefined);
                  }}
                />
              </View>
            ))
          )}
        </ScrollView>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  intro: {
    gap: spacing.s16,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s20,
  },
  text: {...typography.bodyLarge, color: colors.textSecondary},
  codeBox: {
    gap: spacing.s12,
    marginHorizontal: spacing.s16,
    marginBottom: spacing.s20,
    padding: spacing.s16,
    borderWidth: borderWidth.rule,
    borderColor: colors.textPrimary,
  },
  codeLabel: {...typography.sectionLabel, color: colors.textSecondary},
  code: {...typography.displayTitle, color: colors.textPrimary},
  meta: {...typography.small, color: colors.textSecondary},
  empty: {
    ...typography.body,
    color: colors.textSecondary,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s14,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s12,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s10,
    borderBottomWidth: borderWidth.hairline,
    borderBottomColor: colors.border,
  },
  rowText: {...typography.bodyLarge, color: colors.textPrimary, flex: 1},
});
