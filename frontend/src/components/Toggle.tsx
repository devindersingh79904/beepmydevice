/** Square switch; the platform `Switch` is a rounded pill. */

import React, {useEffect, useRef} from 'react';
import {Animated, Pressable, StyleSheet} from 'react-native';

import {colors, radius, sizes} from '@styles/theme';
import {TOGGLE_ANIMATION_MS} from '@utils/constants';

interface ToggleProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  accessibilityLabel: string;
}

export function Toggle({
  value,
  onValueChange,
  accessibilityLabel,
}: ToggleProps): React.JSX.Element {
  const offset = useRef(
    new Animated.Value(value ? sizes.toggleKnobTravel : sizes.toggleKnobInset),
  ).current;

  // The knob starts where it belongs, so only a change animates; and a
  // running slide stops with its toggle rather than updating it unmounted.
  const animatedTo = useRef(value);
  useEffect(() => {
    if (animatedTo.current === value) {
      return undefined;
    }
    animatedTo.current = value;
    const slide = Animated.timing(offset, {
      toValue: value ? sizes.toggleKnobTravel : sizes.toggleKnobInset,
      duration: TOGGLE_ANIMATION_MS,
      useNativeDriver: false,
    });
    slide.start();
    return (): void => slide.stop();
  }, [offset, value]);

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{checked: value}}
      onPress={() => onValueChange(!value)}
      style={[
        styles.track,
        {backgroundColor: value ? colors.toggleOn : colors.toggleOff},
      ]}>
      <Animated.View style={[styles.knob, {left: offset}]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: sizes.toggleWidth,
    height: sizes.toggleHeight,
    borderRadius: radius.none,
    justifyContent: 'center',
  },
  knob: {
    position: 'absolute',
    width: sizes.toggleKnob,
    height: sizes.toggleKnob,
    borderRadius: radius.none,
    backgroundColor: colors.background,
  },
});
