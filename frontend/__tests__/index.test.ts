/**
 * REL-017: React Native Firebase runs a killed app headless for a message, and
 * only index.js executes then, so the handler must be set there, before the
 * app registers, and not from a component.
 */

jest.mock('../src/App', () => ({__esModule: true, default: () => null}));

it('registers the background message handler before the app', () => {
  const order: string[] = [];

  jest.isolateModules(() => {
    const messaging = require('@react-native-firebase/messaging') as {
      setBackgroundMessageHandler: jest.Mock;
    };
    const {AppRegistry} = require('react-native') as typeof import('react-native');
    messaging.setBackgroundMessageHandler.mockImplementation(() => {
      order.push('background handler');
    });
    jest.spyOn(AppRegistry, 'registerComponent').mockImplementation(() => {
      order.push('app');
      return 'BeepMyDevice';
    });

    require('../index');

    expect(messaging.setBackgroundMessageHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Function),
    );
  });

  expect(order).toEqual(['background handler', 'app']);
});
