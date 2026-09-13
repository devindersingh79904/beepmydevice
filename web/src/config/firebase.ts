/**
 * Firebase for the web dashboard: configured, and deliberately inert in
 * Phase 1. Web push would still need a VAPID key, a service worker, and a
 * device registration — which needs a WiFi BSSID no browser can read. The
 * dashboard sends alerts through the REST API, so the SDK is not a dependency.
 */

import {env, firebaseConfigured, webPushConfigured} from '@/config/env';
import {getLogger} from '@/utils/logger';

const logger = getLogger('firebase');

/** Shaped exactly as `initializeApp()` takes it. */
export const firebaseConfig = {
  apiKey: env.firebase.apiKey,
  authDomain: env.firebase.authDomain,
  projectId: env.firebase.projectId,
  storageBucket: env.firebase.storageBucket,
  messagingSenderId: env.firebase.messagingSenderId,
  appId: env.firebase.appId,
} as const;

/** Log once at boot why push does or does not work with this config. */
export function reportFirebaseStatus(): void {
  if (!firebaseConfigured) {
    logger.debug('Firebase is not configured for this build; the dashboard does not need it');
    return;
  }

  if (!webPushConfigured) {
    logger.warn(
      'Firebase is configured but web push is not: no VAPID key (VITE_FIREBASE_VAPID_KEY). ' +
        'The dashboard sends alerts through the REST API and does not need it.',
      {project: env.firebase.projectId},
    );
    return;
  }

  logger.info(
    'Firebase and a VAPID key are present, but web push is not implemented in Phase 1: ' +
      'a browser cannot read a WiFi BSSID, so it cannot join a network alert group.',
    {project: env.firebase.projectId},
  );
}
