/**
 * React Native entry point.
 *
 * Registers the background message handler, then the root component. All
 * application code lives under src/ and is TypeScript; this file stays
 * JavaScript because the native runtime resolves it before the TypeScript
 * transform is available.
 */
// Must be the first import: it installs global.crypto.getRandomValues, which
// Hermes does not provide. `uuid` calls it the moment logger.ts asks for a
// correlation ID -- inside the axios request interceptor -- so without this
// every request throws before it reaches the network and the app reports
// "Could not reach the server" for a server that is perfectly reachable.
import 'react-native-get-random-values';

import {AppRegistry} from 'react-native';

import App from './src/App';
import {name as appName} from './app.json';
import {registerBackgroundHandler} from './src/services/notification';
import {installGlobalErrorHandler} from './src/utils/globalErrors';

// First, so an error anywhere below is logged and shown rather than lost
// (PLAY-022).
installGlobalErrorHandler();

// Before anything registers, as React Native Firebase requires: a killed app
// is started headless for an alert, renders nothing, and only this file runs.
// Inside a component the handler would not exist yet and the alert would not
// ring (REL-017).
registerBackgroundHandler();

AppRegistry.registerComponent(appName, () => App);
