/** `[TIMESTAMP] [LEVEL] [CORRELATION_ID] [SERVICE] [MESSAGE]`, as on the backend. */

/* eslint-disable no-console -- this module is the console boundary. */

import {v4 as uuidv4} from 'uuid';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

const LEVEL_RANK: Record<LogLevel, number> = {
  DEBUG: 0,
  INFO: 1,
  WARNING: 2,
  ERROR: 3,
  CRITICAL: 4,
};

/**
 * A release build writes warnings and errors only (PLAY-025): debug and info
 * lines, with their correlation IDs, have no business in a user's logcat.
 * Mirrors the web logger.
 */
export function minimumLogLevel(isDev: boolean = __DEV__): LogLevel {
  return isDev ? 'DEBUG' : 'WARNING';
}

function isEnabled(level: LogLevel): boolean {
  return LEVEL_RANK[level] >= LEVEL_RANK[minimumLogLevel()];
}

/** One correlation ID per app session, not per request. */
let correlationId: string | null = null;

export function setCorrelationId(newCorrelationId: string): void {
  correlationId = newCorrelationId;
}

export function getCorrelationId(): string {
  if (correlationId === null) {
    correlationId = uuidv4();
  }
  return correlationId;
}

function formatLine(
  level: LogLevel,
  serviceName: string,
  message: string,
): string {
  const timestamp = new Date().toISOString();
  return `[${timestamp}] [${level}] [${getCorrelationId()}] [${serviceName}] ${message}`;
}

function formatContext(context?: Record<string, unknown>): string {
  if (context === undefined) {
    return '';
  }
  return ` ${Object.entries(context)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' ')}`;
}

export interface Logger {
  debug: (message: string, context?: Record<string, unknown>) => void;
  info: (message: string, context?: Record<string, unknown>) => void;
  warn: (message: string, context?: Record<string, unknown>) => void;
  error: (message: string, error?: unknown) => void;
}

export function getLogger(serviceName: string): Logger {
  return {
    debug: (message, context): void => {
      if (isEnabled('DEBUG')) {
        console.log(
          formatLine('DEBUG', serviceName, message) + formatContext(context),
        );
      }
    },
    info: (message, context): void => {
      if (isEnabled('INFO')) {
        console.log(
          formatLine('INFO', serviceName, message) + formatContext(context),
        );
      }
    },
    warn: (message, context) =>
      console.warn(
        formatLine('WARNING', serviceName, message) + formatContext(context),
      ),
    error: (message, error): void => {
      // A separate argument keeps the stack trace in React Native's console.
      console.error(formatLine('ERROR', serviceName, message), error ?? '');
    },
  };
}
