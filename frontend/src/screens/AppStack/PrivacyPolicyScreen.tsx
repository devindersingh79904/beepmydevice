/**
 * Privacy policy. Registered on both stacks so it can be read before agreeing
 * at sign-up. Must agree with `web/src/pages/PrivacyPage.tsx`.
 */

import React from 'react';
import {useNavigation} from '@react-navigation/native';
import {Linking, ScrollView, StyleSheet, Text, View} from 'react-native';

import {Icon, Rule, Screen, ScreenHeader} from '@components/index';
import {borderWidth, colors, sizes, spacing, typography} from '@styles/theme';
import {APP_VERSION, LEGAL} from '@utils/constants';
import {formatLongDate} from '@utils/helpers';

function Heading({children}: {children: string}): React.JSX.Element {
  return <Text style={styles.heading}>{children}</Text>;
}

/** An icon, not a "✓" character: Android renders that in its emoji font. */
function Point({children}: {children: string}): React.JSX.Element {
  return (
    <View style={styles.point}>
      <Icon name="check" size={sizes.iconXs} color={colors.primaryDarker} />
      <Text style={styles.pointText}>{children}</Text>
    </View>
  );
}

function Divider(): React.JSX.Element {
  return <View style={styles.divider} />;
}

export function PrivacyPolicyScreen(): React.JSX.Element {
  const navigation = useNavigation();

  const writeToUs = (): void => {
    void Linking.openURL(`mailto:${LEGAL.PRIVACY_EMAIL}`);
  };

  return (
    <Screen edges={['top']}>
      <ScreenHeader title="Privacy policy" onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.updated}>
          Last updated: {formatLongDate(LEGAL.LAST_UPDATED)}
        </Text>
        <Rule />

        <Text style={styles.prose}>
          BeepMyDevice helps you find and alert your devices on your own WiFi
          network. We built it to work with as little of your data as possible —
          this page explains exactly what we collect and why.
        </Text>

        <Heading>Information we collect</Heading>
        <View style={styles.points}>
          {/* Not "display name" as the canvas says: none is collected. */}
          <Point>Your account email address</Point>
          <Point>Device names, types and battery level you register</Point>
          {/* Not "SSID" as the canvas says: the app holds the BSSID. */}
          <Point>
            Your router&apos;s MAC address — only to match devices on the same
            network
          </Point>
          <Point>
            Push notification tokens, so an alert can reach a device
          </Point>
          <Point>Alert history (timestamps and delivery status)</Point>
        </View>

        <Divider />
        <Heading>How we use information</Heading>
        <View style={styles.points}>
          <Point>To deliver beep and vibration alerts to your devices</Point>
          <Point>To show device status (online, battery, last seen)</Point>
          <Point>To keep your account secure</Point>
          <Point>We never sell your data or use it for advertising</Point>
        </View>

        <Divider />
        <Heading>Data security</Heading>
        <Text style={styles.prose}>
          All traffic between your devices and our servers is encrypted in
          transit, and passwords are stored only as a bcrypt hash.
        </Text>
        {/* Unlike the canvas: alerts never travel over the local network. */}
        <Text style={styles.prose}>
          Alerts are delivered through Apple and Google&apos;s push services,
          not over your local network. Sharing a WiFi network is how we check
          that two devices belong together — it is never how the alert travels.
        </Text>

        <Divider />
        <Heading>Data retention</Heading>
        <Text style={styles.prose}>
          Account data is kept until you delete your account. Alert and device
          activity is kept for {LEGAL.ACTIVITY_RETENTION_DAYS} days. Push tokens
          are kept while the app is installed.
        </Text>

        <Divider />
        <Heading>Third-party services</Heading>
        <Text style={styles.prose}>
          Firebase Cloud Messaging (Android) and the Apple Push Notification
          service (iOS) carry our alerts. They receive a notification token and
          the alert itself — no email address, no password, and nothing about
          your network.
        </Text>

        <Divider />
        <Heading>Your rights</Heading>
        <Text style={styles.prose}>
          You can access, correct, export or delete your data, and turn
          notifications off at any time. Notifications are yours to control in
          Settings.
        </Text>
        {/* Unlike the canvas: there is no account-deletion endpoint yet. */}
        <Text style={styles.prose}>
          Access, export and account deletion have no button yet — write to us
          and we will carry them out.
        </Text>

        <Divider />
        <Heading>Children&apos;s privacy</Heading>
        <Text style={styles.prose}>
          BeepMyDevice is not intended for children under {LEGAL.MINIMUM_AGE},
          and we do not knowingly collect their data. If we discover that we
          have, we delete it immediately.
        </Text>

        <Divider />
        <Heading>Changes to this policy</Heading>
        <Text style={styles.prose}>
          We may update this policy from time to time. Material changes are
          marked by the date at the top of this page.
        </Text>

        <Divider />
        <Heading>Contact us</Heading>
        <Text style={styles.prose}>
          Questions about this policy? Write to{' '}
          <Text
            accessibilityRole="link"
            style={styles.link}
            onPress={writeToUs}>
            {LEGAL.PRIVACY_EMAIL}
          </Text>
          .
        </Text>

        <Text style={styles.version}>v{APP_VERSION}</Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: spacing.s16,
    paddingTop: spacing.s16,
    paddingBottom: spacing.s24,
    gap: spacing.s8,
  },
  updated: {...typography.caption, color: colors.textSecondary},
  prose: {...typography.prose, color: colors.textPrimary},
  heading: {
    ...typography.screenTitle,
    color: colors.textPrimary,
    marginTop: spacing.s8,
  },
  points: {gap: spacing.s8},
  point: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s10},
  pointText: {...typography.prose, color: colors.textPrimary, flex: 1},
  divider: {
    height: borderWidth.hairline,
    backgroundColor: colors.neutral300,
    marginTop: spacing.s12,
    marginBottom: spacing.s4,
  },
  link: {...typography.prose, color: colors.primaryDarker},
  version: {
    ...typography.caption,
    color: colors.textDisabled,
    textAlign: 'center',
    paddingTop: spacing.s24,
  },
});
