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

  /** Firebase web app registration. Public identifiers, inert in Phase 1. */
  firebase: {
    apiKey: read('VITE_FIREBASE_API_KEY', ''),
    authDomain: read('VITE_FIREBASE_AUTH_DOMAIN', ''),
    projectId: read('VITE_FIREBASE_PROJECT_ID', ''),
    storageBucket: read('VITE_FIREBASE_STORAGE_BUCKET', ''),
    messagingSenderId: read('VITE_FIREBASE_MESSAGING_SENDER_ID', ''),
    appId: read('VITE_FIREBASE_APP_ID', ''),
    /** Web Push key pair; without it `getToken()` cannot mint a browser token. */
    vapidKey: read('VITE_FIREBASE_VAPID_KEY', ''),
  },
} as const;

export const firebaseConfigured: boolean =
  env.firebase.apiKey !== '' && env.firebase.projectId !== '' && env.firebase.appId !== '';

export const webPushConfigured: boolean = firebaseConfigured && env.firebase.vapidKey !== '';

/** Log what this build resolved to, flagging defaulted values. */
export function logEnvironment(): void {
  logger.info('Environment resolved', {
    apiBaseUrl: env.apiBaseUrl,
    usingDefaultApi: env.apiBaseUrl === DEFAULTS.apiBaseUrl,
    wsPath: env.wsPath,
    usingDefaultWs: env.wsPath === DEFAULTS.wsPath,
    firebase: firebaseConfigured ? env.firebase.projectId : 'not configured',
    webPush: webPushConfigured ? 'configured' : 'not configured',
  });
}
