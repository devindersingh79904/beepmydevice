/**
 * The Terms of Service, the Privacy Policy or the account-deletion notice,
 * rendered from their single source (`web/legal/documents.json`), which the
 * web dashboard publishes too. Registered on every stack, so each can be read
 * before it is agreed to.
 */

import React from 'react';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import {Icon, Rule, Screen, ScreenHeader} from '@components/index';
import {
  getLegalDocument,
  LEGAL_LAST_UPDATED,
  TERMS_VERSION,
  type LegalBlock,
  type LegalDocumentId,
} from '@/constants/legal';
import {LEGAL_STRINGS} from '@/constants/strings';
import {borderWidth, colors, sizes, spacing, typography} from '@styles/theme';
import {formatLongDate} from '@utils/helpers';

export type LegalRouteParams = {Legal: {document: LegalDocumentId}};

/** An icon, not a "✓" character: Android renders that in its emoji font. */
function Point({children}: {children: string}): React.JSX.Element {
  return (
    <View style={styles.point}>
      <Icon name="check" size={sizes.iconXs} color={colors.primaryDarker} />
      <Text style={styles.prose}>{children}</Text>
    </View>
  );
}

function Block({block}: {block: LegalBlock}): React.JSX.Element {
  if (typeof block === 'string') {
    return <Text style={styles.prose}>{block}</Text>;
  }
  return (
    <View style={styles.points}>
      {block.list.map(item => (
        <Point key={item}>{item}</Point>
      ))}
    </View>
  );
}

export function LegalDocumentScreen(): React.JSX.Element {
  const navigation = useNavigation();
  const {params} = useRoute<RouteProp<LegalRouteParams, 'Legal'>>();
  const document = getLegalDocument(params.document);

  return (
    <Screen>
      <ScreenHeader title={document.title} onBack={navigation.goBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.updated}>
          {LEGAL_STRINGS.versionLine(
            TERMS_VERSION,
            formatLongDate(LEGAL_LAST_UPDATED),
          )}
        </Text>
        <Rule />
        <Text style={styles.prose}>{document.summary}</Text>
        {document.sections.map(section => (
          <View key={section.heading} style={styles.section}>
            <Text style={styles.heading}>{section.heading}</Text>
            {section.body.map(block => (
              <Block
                key={typeof block === 'string' ? block : block.list.join()}
                block={block}
              />
            ))}
          </View>
        ))}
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
  section: {
    gap: spacing.s8,
    paddingTop: spacing.s12,
    borderTopWidth: borderWidth.hairline,
    borderTopColor: colors.neutral300,
  },
  heading: {...typography.screenTitle, color: colors.textPrimary},
  prose: {...typography.prose, color: colors.textPrimary, flex: 1},
  points: {gap: spacing.s8},
  point: {flexDirection: 'row', alignItems: 'flex-start', gap: spacing.s10},
});
