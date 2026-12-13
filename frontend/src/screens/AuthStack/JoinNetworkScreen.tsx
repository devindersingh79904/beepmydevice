/**
 * Join a network with an admin's invite code. Used signed out (a guest phone)
 * and signed in (a member's phone); a BSSID alone admits nobody. Redeeming
 * moves phones out of the network they are in, so it is confirmed first (D12).
 *
 * A guest's first join is also where it accepts the terms, which is what lets
 * the app ask for notifications and fetch a push token at all. The join does
 * not wait for that token: it is sent with whatever token exists (often none),
 * and `useDeviceRegistration` registers the phone again, under the device ID
 * the join stored, as soon as the token arrives -- the same path as a rotated
 * token. Waiting instead would hang the join on a notification prompt the
 * guest may put off.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {StyleSheet, Text, View} from 'react-native';

import {
  Button,
  ConfirmDialog,
  ErrorAlert,
  Icon,
  LocationDisclosure,
  PermissionNotices,
  Screen,
  ScreenHeader,
  TermsConsent,
  TextField,
  FormScrollView,
} from '@components/index';
import type {LegalDocumentId} from '@/constants/legal';
import {INVITE_STRINGS as T} from '@/constants/strings';
import type {AuthStackParamList} from '@/navigation/AuthNavigator';
import {useAuth} from '@hooks/useAuth';
import {useConsent} from '@hooks/useConsent';
import {useErrors} from '@hooks/useErrors';
import {useJoinNetwork, type JoinOutcome} from '@hooks/useJoinNetwork';
import {useRunSafely} from '@hooks/useRunSafely';
import {useSetupNotices} from '@hooks/useSetupNotices';
import {colors, sizes, spacing, typography} from '@styles/theme';

function Joined({
  outcome,
  isGuest,
}: {
  outcome: Extract<JoinOutcome, {kind: 'joined'}>;
  isGuest: boolean;
}): React.JSX.Element {
  const name = outcome.networkName ?? T.NETWORK_FALLBACK;
  const notices = useSetupNotices();
  return (
    <View style={styles.confirmation} testID="join-success">
      <Icon name="check" size={sizes.iconLg} color={colors.primary} />
      <Text style={styles.title}>{T.joinedHeading(name)}</Text>
      <Text style={styles.subtitle}>
        {isGuest ? T.JOINED_GUEST : T.JOINED_MEMBER}
      </Text>
      {outcome.isHome ? null : <Text style={styles.note}>{T.JOINED_AWAY}</Text>}
      {/* What still stops this phone ringing, now that it can be beeped. */}
      <PermissionNotices notices={notices} />
    </View>
  );
}

/** The warning shown before a code is redeemed: what moves, and where from (D12). */
function ConfirmJoin({
  isGuest,
  onConfirm,
  onCancel,
}: {
  isGuest: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  return (
    <ConfirmDialog
      visible
      title={isGuest ? T.CONFIRM_JOIN_TITLE_GUEST : T.CONFIRM_JOIN_TITLE_MEMBER}
      message={
        isGuest ? T.CONFIRM_JOIN_MESSAGE_GUEST : T.CONFIRM_JOIN_MESSAGE_MEMBER
      }
      confirmLabel={T.CONFIRM_JOIN_BUTTON}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/**
 * The terms checkbox a guest ticks here, its one place to accept them (D11),
 * or -- when this install already accepted them -- the line saying so, as Sign
 * up shows it.
 */
interface GuestTerms {
  checked: boolean;
  onChange: (checked: boolean) => void;
  onOpen: (document: LegalDocumentId) => void;
  alreadyAccepted: boolean;
}

interface JoinFormProps {
  showNoWifi: boolean;
  isJoining: boolean;
  codeError: string | undefined;
  /** Set for a guest (signed out); null for an account. */
  terms: GuestTerms | null;
  onChange: () => void;
  onJoin: (code: string) => void;
}

function JoinForm({
  showNoWifi,
  isJoining,
  codeError,
  terms,
  onChange,
  onJoin,
}: JoinFormProps): React.JSX.Element {
  const [code, setCode] = useState('');
  return (
    <>
      <Text style={styles.title}>{T.JOIN_HEADING}</Text>
      <Text style={styles.subtitle}>{T.JOIN_INTRO}</Text>
      {showNoWifi ? (
        <Text style={styles.note} testID="join-no-wifi">
          {T.JOIN_NO_WIFI}
        </Text>
      ) : null}
      <View style={styles.field}>
        <TextField
          label={T.CODE_LABEL}
          testID="invite-code"
          value={code}
          onChangeText={value => {
            setCode(value);
            onChange();
          }}
          placeholder={T.CODE_PLACEHOLDER}
          autoCapitalize="characters"
          error={codeError}
        />
      </View>
      {terms !== null ? (
        <View style={styles.field}>
          <TermsConsent
            checked={terms.checked}
            onChange={terms.onChange}
            onOpenTerms={() => terms.onOpen('terms')}
            onOpenPrivacy={() => terms.onOpen('privacy')}
            alreadyAccepted={terms.alreadyAccepted}
          />
        </View>
      ) : null}
      <Button
        label={T.JOIN_BUTTON}
        onPress={() => onJoin(code)}
        disabled={terms !== null && !terms.alreadyAccepted && !terms.checked}
        isLoading={isJoining}
      />
    </>
  );
}

/**
 * The terms for a guest (`terms` is null for an account, which accepted them
 * on Sign up): the checkbox while this install owes them, the "already
 * accepted" line once it does not, and the step that records a guest's
 * acceptance before its code is sent. Accepted here, once.
 */
function useGuestTerms(
  isAuthenticated: boolean,
  onOpen: (document: LegalDocumentId) => void,
): {terms: GuestTerms | null; acceptBeforeJoin: () => Promise<void>} {
  const [hasAgreed, setAgreed] = useState(false);
  const {hasAcceptedTerms, acceptTerms} = useConsent();
  const isOwed = !isAuthenticated && !hasAcceptedTerms;
  return {
    terms: isAuthenticated
      ? null
      : {
          checked: hasAgreed,
          onChange: setAgreed,
          onOpen,
          alreadyAccepted: hasAcceptedTerms,
        },
    acceptBeforeJoin: () => (isOwed ? acceptTerms() : Promise.resolve()),
  };
}

/** Joining reads the WiFi, so the disclosure comes first (PLAY-006). */
function JoinDisclosure({onBack}: {onBack: () => void}): React.JSX.Element {
  const {acceptLocationDisclosure} = useConsent();
  const runSafely = useRunSafely();
  return (
    <Screen>
      <ScreenHeader title={T.JOIN_TITLE} onBack={onBack} />
      <LocationDisclosure
        onContinue={() => runSafely(acceptLocationDisclosure)}
        onNotNow={onBack}
      />
    </Screen>
  );
}

export function JoinNetworkScreen(): React.JSX.Element {
  const navigation =
    useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const {isAuthenticated} = useAuth();
  const {errors, clearErrors} = useErrors();
  const {checkCode, join, isJoining, codeError, clearCodeError, outcome} =
    useJoinNetwork();
  const [pendingCode, setPendingCode] = useState<string | null>(null);
  const {locationDisclosure} = useConsent();
  const guest = useGuestTerms(isAuthenticated, document =>
    navigation.navigate('Legal', {document}),
  );
  const runSafely = useRunSafely();

  if (locationDisclosure !== 'accepted') {
    return <JoinDisclosure onBack={navigation.goBack} />;
  }

  return (
    <Screen>
      <ScreenHeader title={T.JOIN_TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <FormScrollView contentContainerStyle={styles.content}>
          {outcome?.kind === 'joined' ? (
            <Joined outcome={outcome} isGuest={!isAuthenticated} />
          ) : (
            <JoinForm
              showNoWifi={outcome?.kind === 'no-wifi'}
              isJoining={isJoining}
              codeError={codeError}
              terms={guest.terms}
              onChange={clearCodeError}
              onJoin={code => {
                if (checkCode(code)) {
                  setPendingCode(code);
                }
              }}
            />
          )}
        </FormScrollView>
      </View>
      {pendingCode !== null ? (
        <ConfirmJoin
          isGuest={!isAuthenticated}
          onConfirm={() => {
            setPendingCode(null);
            // A guest's acceptance is recorded before anything is sent.
            runSafely(async () => {
              await guest.acceptBeforeJoin();
              await join(pendingCode);
            });
          }}
          onCancel={() => setPendingCode(null)}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {flex: 1},
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.s20,
    paddingTop: spacing.s24,
    paddingBottom: spacing.s24,
  },
  confirmation: {gap: spacing.s12},
  title: {...typography.authTitle, color: colors.textPrimary},
  subtitle: {
    ...typography.bodyLarge,
    color: colors.textSecondary,
    marginTop: spacing.s6,
    marginBottom: spacing.s24,
  },
  note: {
    ...typography.body,
    color: colors.textPrimary,
    marginBottom: spacing.s24,
  },
  field: {marginBottom: spacing.s24},
});
