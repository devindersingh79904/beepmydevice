/**
 * Catches a render error so it shows a way back instead of closing the app
 * (in a release build a fatal JS error kills it). PLAY-013. A fatal error
 * outside rendering -- a timer, an event handler -- reaches the same fallback
 * through the global handler (`utils/globalErrors.ts`, PLAY-022).
 */

import React, {Component, type ErrorInfo, type ReactNode} from 'react';
import {StyleSheet, Text, View} from 'react-native';

import {ERROR_BOUNDARY_STRINGS as T} from '@/constants/strings';
import {colors, spacing, typography} from '@styles/theme';
import {onUnexpectedError} from '@utils/globalErrors';
import {getLogger} from '@utils/logger';

import {Button} from './Button';

const logger = getLogger('error-boundary');

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {hasError: false};

  private unsubscribe: (() => void) | null = null;

  componentDidMount(): void {
    this.unsubscribe = onUnexpectedError(isFatal => {
      if (!isFatal) {
        return false;
      }
      this.setState({hasError: true});
      return true;
    });
  }

  componentWillUnmount(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return {hasError: true};
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error('A screen failed to render', {
      error,
      componentStack: info.componentStack,
    });
  }

  private readonly restart = (): void => {
    this.setState({hasError: false});
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <View style={styles.fallback} accessibilityRole="alert">
        <Text style={styles.title}>{T.TITLE}</Text>
        <Text style={styles.message}>{T.MESSAGE}</Text>
        <Button label={T.RESTART} onPress={this.restart} />
      </View>
    );
  }
}

const styles = StyleSheet.create({
  fallback: {
    flex: 1,
    justifyContent: 'center',
    gap: spacing.s16,
    padding: spacing.s24,
    backgroundColor: colors.background,
  },
  title: {...typography.authTitle, color: colors.textPrimary},
  message: {...typography.bodyLarge, color: colors.textSecondary},
});
