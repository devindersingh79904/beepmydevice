/**
 * Network members (D10): the admin removes a member, and a member leaves a
 * network they joined. Both ask first, since coming back takes a new invite.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ConfirmDialog,
  ErrorAlert,
  Screen,
  ScreenHeader,
  SettingsSectionHeader,
  Toast,
} from '@components/index';
import {INVITE_STRINGS, MEMBER_STRINGS as T} from '@/constants/strings';
import {useErrors} from '@hooks/useErrors';
import {useMembers} from '@hooks/useMembers';
import {useToast} from '@hooks/useToast';
import {useRunSafely} from '@hooks/useRunSafely';
import {borderWidth, colors, spacing, typography} from '@styles/theme';
import {formatDate} from '@utils/helpers';
import type {Member, Membership} from '@/types/network';

/** What the confirmation dialog is about to do. */
type Pending =
  | {kind: 'remove'; member: Member}
  | {kind: 'leave'; membership: Membership}
  | null;

function networkLabel(membership: Membership): string {
  return membership.network_name ?? INVITE_STRINGS.NETWORK_FALLBACK;
}

function Row({
  title,
  meta,
  actionLabel,
  onAction,
}: {
  title: string;
  meta: string;
  actionLabel: string;
  onAction: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowMeta}>{meta}</Text>
      </View>
      <Button
        label={actionLabel}
        variant="ghost"
        size="card"
        onPress={onAction}
      />
    </View>
  );
}

function dialogText(pending: NonNullable<Pending>): {
  title: string;
  message: string;
  confirmLabel: string;
} {
  if (pending.kind === 'remove') {
    return {
      title: T.removeTitle(pending.member.email),
      message: T.REMOVE_MESSAGE,
      confirmLabel: T.REMOVE_BUTTON,
    };
  }
  return {
    title: T.leaveTitle(networkLabel(pending.membership)),
    message: T.LEAVE_MESSAGE,
    confirmLabel: T.LEAVE_BUTTON,
  };
}

function MemberRows({
  members,
  onRemove,
}: {
  members: Member[];
  onRemove: (member: Member) => void;
}): React.JSX.Element {
  if (members.length === 0) {
    return <Text style={styles.empty}>{T.NO_MEMBERS}</Text>;
  }
  return (
    <>
      {members.map(member => (
        <Row
          key={member.user_id}
          title={member.email}
          meta={T.deviceCount(member.device_count)}
          actionLabel={T.REMOVE_BUTTON}
          onAction={() => onRemove(member)}
        />
      ))}
    </>
  );
}

function MembershipRows({
  memberships,
  onLeave,
}: {
  memberships: Membership[];
  onLeave: (membership: Membership) => void;
}): React.JSX.Element {
  if (memberships.length === 0) {
    return <Text style={styles.empty}>{T.NO_JOINED}</Text>;
  }
  return (
    <>
      {memberships.map(membership => (
        <Row
          key={membership.wifi_id}
          title={networkLabel(membership)}
          meta={T.joinedOn(formatDate(membership.joined_at))}
          actionLabel={T.LEAVE_BUTTON}
          onAction={() => onLeave(membership)}
        />
      ))}
    </>
  );
}

interface PendingAction {
  pending: Pending;
  setPending: (next: Pending) => void;
  isBusy: boolean;
  confirm: () => void;
}

/** Holds the action awaiting confirmation, and runs it once confirmed. */
function usePendingAction(
  members: ReturnType<typeof useMembers>,
  showToast: ReturnType<typeof useToast>['showToast'],
): PendingAction {
  const [pending, setPending] = useState<Pending>(null);
  const [isBusy, setBusy] = useState(false);
  const runSafely = useRunSafely();

  const run = async (action: NonNullable<Pending>): Promise<void> => {
    setBusy(true);
    let done = false;
    try {
      done =
        action.kind === 'remove'
          ? await members.removeMember(action.member.user_id)
          : await members.leave(action.membership.wifi_id);
    } finally {
      setBusy(false);
      setPending(null);
    }
    if (done) {
      showToast('success', action.kind === 'remove' ? T.REMOVED : T.LEFT);
    }
  };

  const confirm = (): void => {
    if (pending !== null) {
      runSafely(() => run(pending));
    }
  };

  return {pending, setPending, isBusy, confirm};
}

export function MembersScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {errors, clearErrors} = useErrors();
  const {toast, showToast, dismissToast} = useToast();
  const members = useMembers();
  const {pending, setPending, isBusy, confirm} = usePendingAction(
    members,
    showToast,
  );

  return (
    <Screen>
      <ScreenHeader title={T.TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <ScrollView>
          <Text style={styles.intro}>{T.INTRO}</Text>
          <SettingsSectionHeader>{T.MEMBERS_SECTION}</SettingsSectionHeader>
          <MemberRows
            members={members.members}
            onRemove={member => setPending({kind: 'remove', member})}
          />
          <SettingsSectionHeader>{T.JOINED_SECTION}</SettingsSectionHeader>
          <MembershipRows
            memberships={members.memberships}
            onLeave={membership => setPending({kind: 'leave', membership})}
          />
        </ScrollView>
        <Toast toast={toast} onDismiss={dismissToast} />
      </View>
      {pending !== null ? (
        <ConfirmDialog
          visible
          {...dialogText(pending)}
          isBusy={isBusy}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  intro: {
    ...typography.bodyLarge,
    color: colors.textSecondary,
    paddingHorizontal: spacing.s16,
    paddingVertical: spacing.s20,
  },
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
  rowText: {flex: 1},
  rowTitle: {...typography.bodyLarge, color: colors.textPrimary},
  rowMeta: {...typography.caption, color: colors.textSecondary},
});
