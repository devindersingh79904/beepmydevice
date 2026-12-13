/**
 * A help topic: how to register a device (R-008), or the battery settings that
 * keep alerts ringing on phones that stop background apps (PLAY-039). Laid out
 * like the legal documents -- the canvas has no help screen of its own, so it
 * reuses the one document layout the app already has.
 */

import React from 'react';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {Button, Rule, Screen, ScreenHeader} from '@components/index';
import {
  BATTERY_HELP,
  HELP_STRINGS,
  REGISTER_HELP,
  type HelpTopic,
} from '@/constants/strings';
import {useAppSettings} from '@hooks/useAppSettings';
import {useRunSafely} from '@hooks/useRunSafely';
import {borderWidth, colors, spacing, typography} from '@styles/theme';

export type HelpTopicId = 'register' | 'battery';

type HelpRouteParams = {Help: {topic: HelpTopicId}};

const TOPICS: Record<HelpTopicId, HelpTopic> = {
  register: REGISTER_HELP,
  battery: BATTERY_HELP,
};

function Steps({steps}: {steps: readonly string[]}): React.JSX.Element {
  return (
    <View style={styles.steps}>
      {steps.map((step, index) => (
        <View key={step} style={styles.step}>
          <Text style={styles.number}>{`${index + 1}.`}</Text>
          <Text style={styles.prose}>{step}</Text>
        </View>
      ))}
    </View>
  );
}

export function HelpScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {params} = useRoute<RouteProp<HelpRouteParams, 'Help'>>();
  const {openAppSettings} = useAppSettings();
  const runSafely = useRunSafely();
  const topic = TOPICS[params.topic];

  return (
    <Screen>
      <ScreenHeader title={topic.title} onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.prose}>{topic.intro}</Text>
        <Rule />
        {topic.sections.map(section => (
          <View key={section.heading} style={styles.section}>
            <Text style={styles.heading}>{section.heading}</Text>
            <Steps steps={section.steps} />
          </View>
        ))}
        {params.topic === 'battery' ? (
          <View style={styles.action}>
            <Button
              label={HELP_STRINGS.OPEN_APP_SETTINGS}
              variant="outlineAccent"
              alignStart
              onPress={() => runSafely(openAppSettings)}
            />
          </View>
        ) : null}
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
  section: {
    gap: spacing.s8,
    paddingTop: spacing.s12,
    borderTopWidth: borderWidth.hairline,
    borderTopColor: colors.neutral300,
  },
  heading: {...typography.screenTitle, color: colors.textPrimary},
  prose: {...typography.prose, color: colors.textPrimary, flex: 1},
  steps: {gap: spacing.s8},
  step: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s10},
  number: {...typography.prose, color: colors.primaryDarker},
  action: {paddingTop: spacing.s16},
});
