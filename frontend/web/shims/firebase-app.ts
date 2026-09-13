/** `@react-native-firebase/app` on the web; only satisfies the import. */

const app = {
  name: '[DEFAULT]',
  options: {},
};

const firebase = {
  app: () => app,
  apps: [app],
  initializeApp: () => app,
};

export default firebase;
