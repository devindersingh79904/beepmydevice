/**
 * A scrolling form that keeps the focused field above the soft keyboard. One
 * place for it: at target SDK 36 the app is edge-to-edge, so Android no longer
 * resizes the window for the keyboard (REL-022, PLAY-041).
 *
 * KeyboardAvoidingView was not enough: it compares its layout, relative to its
 * parent, with the keyboard's position on screen, so under a status bar it
 * lifted too little, and it never scrolled the focused field into view. Here
 * both are measured in window coordinates, the form shrinks to end at the
 * keyboard, and once it has, the focused field is scrolled above it.
 */

import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Keyboard,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {spacing} from '@styles/theme';
import {SCROLL_EVENT_THROTTLE_MS} from '@utils/constants';

/** Room left between the focused field and the top of the keyboard. */
const FOCUSED_FIELD_CLEARANCE = spacing.s16;

interface FormScrollViewProps {
  children: React.ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
}

/** The keyboard's top edge in window coordinates, or null while it is hidden. */
function useKeyboardTop(): number | null {
  const [top, setTop] = useState<number | null>(null);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', event =>
      setTop(event.endCoordinates.screenY),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setTop(null));
    return (): void => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return top;
}

export function FormScrollView({
  children,
  contentContainerStyle,
}: FormScrollViewProps): React.JSX.Element {
  const frame = useRef<React.ComponentRef<typeof View>>(null);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollY = useRef(0);
  const keyboardTop = useKeyboardTop();
  const [keyboardOverlap, setKeyboardOverlap] = useState(0);

  useEffect(() => {
    if (keyboardTop === null) {
      setKeyboardOverlap(0);
      return;
    }
    frame.current?.measureInWindow((_x, y, _width, height) =>
      setKeyboardOverlap(Math.max(0, y + height - keyboardTop)),
    );
  }, [keyboardTop]);

  /** Runs once the form has shrunk, so there is room to scroll into. */
  const revealFocusedField = useCallback((): void => {
    const field = TextInput.State.currentlyFocusedInput();
    if (keyboardTop === null || !field) {
      return;
    }
    field.measureInWindow((_x, y, _width, height) => {
      const hiddenBy = y + height + FOCUSED_FIELD_CLEARANCE - keyboardTop;
      if (hiddenBy > 0) {
        scroll.current?.scrollTo({y: scrollY.current + hiddenBy});
      }
    });
  }, [keyboardTop]);

  return (
    <View ref={frame} style={[styles.flex, {paddingBottom: keyboardOverlap}]}>
      <ScrollView
        ref={scroll}
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps="handled"
        onLayout={revealFocusedField}
        onScroll={event => {
          scrollY.current = event.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={SCROLL_EVENT_THROTTLE_MS}>
        {children}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
});
