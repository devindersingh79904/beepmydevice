/**
 * Labelled text input. An `error` takes precedence over a `hint`. The reveal is
 * an icon, not a SHOW/HIDE label, so toggling it never reflows the input.
 */

import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import type {KeyboardTypeOptions} from 'react-native';

import {Icon} from '@components/Icon';
import {COMMON_STRINGS} from '@/constants/strings';
import {
  borderWidth,
  colors,
  radius,
  sizes,
  spacing,
  typography,
} from '@styles/theme';

export type FieldHintTone = 'neutral' | 'positive' | 'error';

interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  /** Masks the value and renders the reveal control. */
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  /** Validation failure. Accents the border and prints below, prefixed "✗". */
  error?: string;
  /** Non-error message below the field, e.g. "✓ Available". */
  hint?: string;
  hintTone?: FieldHintTone;
  /** Hard cap on typed characters, e.g. MAX_PASSWORD_LENGTH. */
  maxLength?: number;
  testID?: string;
}

const HINT_COLORS: Record<FieldHintTone, string> = {
  neutral: colors.textSecondary,
  positive: colors.textTertiary,
  error: colors.errorText,
};

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  secure = false,
  keyboardType,
  autoCapitalize = 'none',
  error,
  hint,
  hintTone = 'neutral',
  maxLength,
  testID,
}: TextFieldProps): React.JSX.Element {
  const [isFocused, setIsFocused] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);

  const hasError = error !== undefined && error.length > 0;
  const borderColor = hasError
    ? colors.primary
    : isFocused
      ? colors.primary
      : colors.divider;

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.box, {borderColor}]}>
        <TextInput
          testID={testID}
          style={styles.input}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.textDisabled}
          secureTextEntry={secure && !isRevealed}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          maxLength={maxLength}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          accessibilityLabel={label}
        />
        {secure ? (
          <RevealButton
            isRevealed={isRevealed}
            onToggle={() => setIsRevealed(current => !current)}
          />
        ) : null}
      </View>
      <FieldMessage error={error} hint={hint} hintTone={hintTone} />
    </View>
  );
}

interface RevealButtonProps {
  isRevealed: boolean;
  onToggle: () => void;
}

/** The eye icon that shows or masks a password. */
function RevealButton({
  isRevealed,
  onToggle,
}: RevealButtonProps): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        isRevealed ? COMMON_STRINGS.HIDE_PASSWORD : COMMON_STRINGS.SHOW_PASSWORD
      }
      onPress={onToggle}
      hitSlop={spacing.s8}
      style={styles.reveal}>
      <Icon
        name={isRevealed ? 'eye-off' : 'eye'}
        size={sizes.iconSm}
        color={isRevealed ? colors.primary : colors.textSecondary}
      />
    </Pressable>
  );
}

type FieldMessageProps = Pick<TextFieldProps, 'error' | 'hint'> & {
  hintTone: FieldHintTone;
};

/** The line under the field: an error wins over a hint. */
function FieldMessage({
  error,
  hint,
  hintTone,
}: FieldMessageProps): React.JSX.Element | null {
  if (error !== undefined && error.length > 0) {
    return (
      <Text style={[styles.message, {color: colors.errorText}]}>
        {`✗ ${error}`}
      </Text>
    );
  }
  if (hint !== undefined && hint.length > 0) {
    return (
      <Text style={[styles.message, {color: HINT_COLORS[hintTone]}]}>
        {hint}
      </Text>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  label: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: spacing.s4,
  },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: sizes.inputHeight,
    backgroundColor: colors.surface,
    borderWidth: borderWidth.hairline,
    borderRadius: radius.none,
  },
  input: {
    ...typography.body,
    flex: 1,
    color: colors.textPrimary,
    paddingHorizontal: spacing.s10,
    paddingVertical: spacing.s6,
  },
  reveal: {
    paddingHorizontal: spacing.s12,
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  message: {
    ...typography.captionStrong,
    marginTop: spacing.s4,
  },
});
