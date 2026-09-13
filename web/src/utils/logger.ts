/**
 * Client-side logging, in the format the backend and mobile app share:
 *
 *   [TIMESTAMP] [LEVEL] [CORRELATION_ID] [SERVICE] [MESSAGE] key=value …
 */

/* eslint-disable no-console -- this module *is* the console boundary. */

import {LOG_LEVELS, LOG_REDACTED_KEYS, MIN_LOG_LEVEL} from './constants';
import type {LogLevel} from './constants';
import {getCorrelationId} from './correlation';

/** Checked before formatting, so DEBUG lines cost nothing when filtered out. */
function enabled(level: LogLevel): boolean {
  return LOG_LEVELS.indexOf(level) >= LOG_LEVELS.indexOf(MIN_LOG_LEVEL);
}

function formatLine(level: LogLevel, service: string, message: string): string {
  return `[${new Date().toISOString()}] [${level}] [${getCorrelationId()}] [${service}] ${message}`;
}

/** Render context as `key=value` pairs, redacting anything that looks like a credential. */
function formatContext(context?: Record<string, unknown>): string {
  if (context === undefined) {
    return '';
  }

  const pairs = Object.entries(context).map(([key, value]) => {
    const redact = LOG_REDACTED_KEYS.some(marker => key.toLowerCase().includes(marker));
    return `${key}=${redact ? '[redacted]' : String(value)}`;
  });

  return pairs.length === 0 ? '' : ` ${pairs.join(' ')}`;
}

export interface Logger {
  debug: (message: string, context?: Record<string, unknown>) => void;
  info: (message: string, context?: Record<string, unknown>) => void;
  warn: (message: string, context?: Record<string, unknown>) => void;
  error: (message: string, error?: unknown, context?: Record<string, unknown>) => void;
}

/** A logger bound to one service name; use the module's own name. */
export function getLogger(service: string): Logger {
  return {
    debug: (message, context) => {
      if (enabled('DEBUG')) {
        console.log(formatLine('DEBUG', service, message) + formatContext(context));
      }
    },

    info: (message, context) => {
      if (enabled('INFO')) {
        console.log(formatLine('INFO', service, message) + formatContext(context));
      }
    },

    warn: (message, context) => {
      if (enabled('WARNING')) {
        console.warn(formatLine('WARNING', service, message) + formatContext(context));
      }
    },

    error: (message, error, context) => {
      if (!enabled('ERROR')) {
        return;
      }
      // A separate argument keeps the error inspectable, with its stack.
      console.error(formatLine('ERROR', service, message) + formatContext(context), error ?? '');
    },
  };
}
