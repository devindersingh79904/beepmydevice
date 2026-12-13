/**
 * Settings > NETWORK (FEAT-009): the network this phone is on -- its name,
 * the SSID the router broadcasts, every router identifier (BSSID) it answers
 * to, and how many invited members it has (the admin is not counted). Its
 * admin can rename it. Also the way in to "Devices on your WiFi" (FEAT-007),
 * for the admin who can scan.
 *
 * The record is loaded once by the screen (useNetworkRecord) and passed in,
 * so the same answer to "is this the admin?" gates every control on it --
 * except the Discovered link, which the screen gates on the registration's
 * isNetworkAdmin, as the Dashboard gates its Scan footer, so it still shows
 * on an older API that cannot answer (see SettingsScreen's
 * useOpenDiscovered).
 */

import React, {useState} from 'react';

import {
  ConfirmDialog,
  SettingsRow,
  SettingsSectionHeader,
  TextField,
} from '@components/index';
import {DISCOVERED_STRINGS, NETWORK_STRINGS as S} from '@/constants/strings';
import {useErrors} from '@hooks/useErrors';
import type {UseNetworkRecordResult} from '@hooks/useNetworkRecord';
import type {RunSafely} from '@hooks/useRunSafely';
import type {NetworkRecord} from '@/types/network';
import {NETWORK_NAME_MAX_LENGTH} from '@utils/constants';

/** The field a VAL_* error from PATCH /networks/current names. */
const NAME_FIELD = 'name';

interface NetworkSectionProps {
  runSafely: RunSafely;
  onRenamed: () => void;
  /** The screen's one network record, from useNetworkRecord. */
  record: UseNetworkRecordResult;
  /**
   * Shown only to whoever may scan: the admin (or an API that cannot say).
   * Decided by the screen from the registration flag, not from `record`.
   */
  onOpenDiscovered?: () => void;
}

/** 1..NETWORK_NAME_MAX_LENGTH characters once trimmed, as the API requires. */
export function isValidNetworkName(name: string): boolean {
  const length = name.trim().length;
  return length > 0 && length <= NETWORK_NAME_MAX_LENGTH;
}

function NetworkRows({network}: {network: NetworkRecord}): React.JSX.Element {
  return (
    <>
      <SettingsRow
        label={S.NAME}
        icon="home"
        value={network.name ?? network.ssid ?? S.UNNAMED}
      />
      <SettingsRow
        label={S.SSID}
        icon="wifi"
        value={network.ssid ?? S.SSID_UNKNOWN}
      />
      <SettingsRow
        label={network.bssids.length === 1 ? S.ROUTER : S.ROUTERS}
        subLabel={network.bssids.join('\n')}
        icon="shield"
      />
      <SettingsRow
        label={S.MEMBERS}
        icon="users"
        value={S.invitedMembers(network.member_count)}
      />
      <SettingsRow
        label={S.ROLE}
        value={network.is_admin ? S.ROLE_ADMIN : S.ROLE_MEMBER}
      />
    </>
  );
}

interface RenameDialogProps {
  visible: boolean;
  initialName: string;
  isBusy: boolean;
  onSave: (name: string) => void;
  onCancel: () => void;
}

function RenameNetworkDialog({
  visible,
  initialName,
  isBusy,
  onSave,
  onCancel,
}: RenameDialogProps): React.JSX.Element {
  const {fieldErrors} = useErrors();
  const [name, setName] = useState(initialName);
  const [isTouched, setTouched] = useState(false);
  const localError =
    isTouched && !isValidNetworkName(name)
      ? S.renameLength(NETWORK_NAME_MAX_LENGTH)
      : undefined;

  const save = (): void => {
    setTouched(true);
    if (isValidNetworkName(name)) {
      onSave(name);
    }
  };

  return (
    <ConfirmDialog
      visible={visible}
      title={S.RENAME_TITLE}
      confirmLabel={S.RENAME_CONFIRM}
      isBusy={isBusy}
      onConfirm={save}
      onCancel={onCancel}>
      <TextField
        label={S.RENAME_LABEL}
        value={name}
        onChangeText={setName}
        placeholder={S.RENAME_PLACEHOLDER}
        autoCapitalize="words"
        error={localError ?? fieldErrors[NAME_FIELD]}
      />
    </ConfirmDialog>
  );
}

export function NetworkSection({
  runSafely,
  onRenamed,
  onOpenDiscovered,
  record,
}: NetworkSectionProps): React.JSX.Element {
  const {network, isLoading, isAdmin, isRenaming, rename} = record;
  const [isRenameOpen, setRenameOpen] = useState(false);

  const onSave = (name: string): void =>
    runSafely(async () => {
      if (await rename(name)) {
        setRenameOpen(false);
        onRenamed();
      }
    });

  return (
    <>
      <SettingsSectionHeader>{S.SECTION}</SettingsSectionHeader>
      {network !== null ? <NetworkRows network={network} /> : null}
      {network === null && !isLoading ? (
        <SettingsRow label={S.NO_NETWORK} icon="wifi-off" />
      ) : null}
      {isAdmin ? (
        <SettingsRow
          label={S.RENAME_ROW}
          icon="edit-2"
          onPress={() => setRenameOpen(true)}
        />
      ) : null}
      {onOpenDiscovered !== undefined ? (
        <SettingsRow
          label={DISCOVERED_STRINGS.SETTINGS_ROW}
          subLabel={DISCOVERED_STRINGS.SETTINGS_ROW_SUB}
          icon="tv"
          onPress={onOpenDiscovered}
        />
      ) : null}
      {isRenameOpen && isAdmin && network !== null ? (
        <RenameNetworkDialog
          visible
          initialName={network.name ?? ''}
          isBusy={isRenaming}
          onSave={onSave}
          onCancel={() => setRenameOpen(false)}
        />
      ) : null}
    </>
  );
}
