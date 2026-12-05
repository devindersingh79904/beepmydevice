/**
 * Join a network with an admin's invite code. Used signed out (a guest phone)
 * and signed in (a member's phone); a BSSID alone admits nobody.
 */

import React, {useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  Button,
  ErrorAlert,
  Icon,
  Screen,
  ScreenHeader,
  TextField,
} from '@components/index';
import {INVITE_STRINGS as T} from '@/constants/strings';
import {useAuth} from '@hooks/useAuth';
import {useErrors} from '@hooks/useErrors';
import {useJoinNetwork, type JoinOutcome} from '@hooks/useJoinNetwork';
import {colors, sizes, spacing, typography} from '@styles/theme';

function Joined({
  outcome,
  isGuest,
}: {
  outcome: Extract<JoinOutcome, {kind: 'joined'}>;
  isGuest: boolean;
}): React.JSX.Element {
  const name = outcome.networkName ?? T.NETWORK_FALLBACK;
  return (
    <View style={styles.confirmation} testID="join-success">
      <Icon name="check" size={sizes.iconLg} color={colors.primary} />
      <Text style={styles.title}>{T.joinedHeading(name)}</Text>
      <Text style={styles.subtitle}>
        {isGuest ? T.JOINED_GUEST : T.JOINED_MEMBER}
      </Text>
      {outcome.isHome ? null : <Text style={styles.note}>{T.JOINED_AWAY}</Text>}
    </View>
  );
}

interface JoinFormProps {
  showNoWifi: boolean;
  isJoining: boolean;
  codeError: string | undefined;
  onChange: () => void;
  onJoin: (code: string) => void;
}

function JoinForm({
  showNoWifi,
  isJoining,
  codeError,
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
      <Button
        label={T.JOIN_BUTTON}
        onPress={() => onJoin(code)}
        isLoading={isJoining}
      />
    </>
  );
}

export function JoinNetworkScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {isAuthenticated} = useAuth();
  const {errors, clearErrors} = useErrors();
  const {join, isJoining, codeError, clearCodeError, outcome} =
    useJoinNetwork();

  return (
    <Screen edges={['top']}>
      <ScreenHeader title={T.JOIN_TITLE} onBack={navigation.goBack} />
      <View style={styles.body}>
        <ErrorAlert errors={errors} onDismiss={clearErrors} />
        <KeyboardAvoidingView
          style={styles.body}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            {outcome?.kind === 'joined' ? (
              <Joined outcome={outcome} isGuest={!isAuthenticated} />
            ) : (
              <JoinForm
                showNoWifi={outcome?.kind === 'no-wifi'}
                isJoining={isJoining}
                codeError={codeError}
                onChange={clearCodeError}
                onJoin={code => {
                  join(code).catch(() => undefined);
                }}
              />
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </View>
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
