/**
 * Shown before anything else until consent is complete: the terms, then the
 * location disclosure. The legal documents are on this stack so they can be
 * read before they are accepted.
 */

import React from 'react';
import {createNativeStackNavigator} from '@react-navigation/native-stack';

import type {LegalDocumentId} from '@/constants/legal';
import {LegalDocumentScreen} from '@screens/AppStack/LegalDocumentScreen';
import {LocationDisclosureScreen} from '@screens/Consent/LocationDisclosureScreen';
import {TermsAcceptScreen} from '@screens/Consent/TermsAcceptScreen';

export type ConsentStackParamList = {
  TermsAccept: undefined;
  LocationDisclosure: undefined;
  Legal: {document: LegalDocumentId};
};

export type ConsentStep = 'TermsAccept' | 'LocationDisclosure';

const Stack = createNativeStackNavigator<ConsentStackParamList>();

export function ConsentNavigator({
  step,
}: {
  step: ConsentStep;
}): React.JSX.Element {
  return (
    <Stack.Navigator screenOptions={{headerShown: false}}>
      {/* Only the step owed is a route, so when it changes the stack moves
          on by itself; a kept container state cannot strand it (PLAY-047). */}
      {step === 'TermsAccept' ? (
        <Stack.Screen name="TermsAccept" component={TermsAcceptScreen} />
      ) : (
        <Stack.Screen
          name="LocationDisclosure"
          component={LocationDisclosureScreen}
        />
      )}
      <Stack.Screen name="Legal" component={LegalDocumentScreen} />
    </Stack.Navigator>
  );
}
