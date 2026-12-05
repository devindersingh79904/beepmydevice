/**
 * Runs before every test, after the framework is installed (jest.setup.js runs
 * too early for beforeEach). Tests clear AsyncStorage themselves; the keychain
 * mock has no such call, so it is emptied here.
 */

/* eslint-env jest */

beforeEach(() => {
  require('react-native-keychain').__entries.clear();
});
