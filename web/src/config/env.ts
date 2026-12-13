/**
 * Environment, read once and defaulted. Every `import.meta.env` read goes
 * through here: a missing variable must not break the boot, and what was
 * resolved is logged once.
 */

import {getLogger} from '@/utils/logger';

const logger = getLogger('env');

/** Blank counts as absent. */
function read(name: keyof ImportMetaEnv, fallback: string): string {
  const value = import.meta.env[name];
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  return value.trim();
}

/** Same-origin paths, proxied by Vite in dev and nginx in production. */
const DEFAULTS = {
  apiBaseUrl: '/api/v1',
  wsPath: '/ws/status',
} as const;

export const env = {
  apiBaseUrl: read('VITE_API_BASE_URL', DEFAULTS.apiBaseUrl),
  /** Path or absolute URL for the status WebSocket. */
  wsPath: read('VITE_WS_URL', DEFAULTS.wsPath),
} as const;

/** Log what this build resolved to, flagging defaulted values. */
export function logEnvironment(): void {
  logger.info('Environment resolved', {
    apiBaseUrl: env.apiBaseUrl,
    usingDefaultApi: env.apiBaseUrl === DEFAULTS.apiBaseUrl,
    wsPath: env.wsPath,
    usingDefaultWs: env.wsPath === DEFAULTS.wsPath,
  });
}
