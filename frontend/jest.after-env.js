/**
 * Runs before every test, after the framework is installed (jest.setup.js runs
 * too early for beforeEach). Tests clear AsyncStorage themselves; the keychain
 * mock has no such call, so it is emptied here.
 *
 * The app's own log lines (utils/logger.ts) are kept out of the output
 * (PLAY-044): every expected failure path logs, and a run printed some 150
 * of them, which buried the warnings that matter -- React's act() warnings,
 * prop-type and key errors. Anything that is not a logger line still prints.
 * A test that asserts on console output spies on it itself, as before.
 *
 * Any other console.error fails the test that printed it: an act() warning,
 * a key or prop error, an update to an unmounted tree. The run is kept at
 * zero of them, so a new one is a regression rather than more noise. A test
 * that expects one replaces the spy's implementation (jest.spyOn(console,
 * 'error').mockImplementation()), and that is not counted.
 */

/* eslint-env jest */

const LOGGER_LINE =
  /^\[\d{4}-\d{2}-\d{2}T[^\]]*\] \[(DEBUG|INFO|WARNING|ERROR|CRITICAL)\] /;

const consoleSpies = [];

/** console.error lines printed during the current test, not the logger's. */
let unexpectedErrors = [];

/** Enough promise hops for restore -> list -> name to finish. */
const SETTLE_TICKS = 50;

function quietLoggerLines(method) {
  const original = console[method];
  consoleSpies.push(
    jest.spyOn(console, method).mockImplementation((first, ...rest) => {
      if (typeof first === 'string' && LOGGER_LINE.test(first)) {
        return;
      }
      if (method === 'error') {
        unexpectedErrors.push(String(first).split('\n')[0]);
      }
      original.call(console, first, ...rest);
    }),
  );
}

beforeEach(() => {
  unexpectedErrors = [];
  require('react-native-keychain').__entries.clear();
  ['log', 'info', 'debug', 'warn', 'error'].forEach(quietLoggerLines);
});

/**
 * Lets the providers' last async steps (session restore, the device list, the
 * network name) land inside act() before the tree is unmounted. A test that
 * stops at its first findBy* otherwise leaves them to resolve outside act, and
 * each prints an act() warning that says nothing about the test.
 */
afterEach(async () => {
  // React's own act: requiring the testing library here would register its
  // hooks from inside a test.
  const {act} = require('react');
  // Microtasks only: a timer would hang under a test's fake timers.
  await act(async () => {
    for (let tick = 0; tick < SETTLE_TICKS; tick += 1) {
      await Promise.resolve();
    }
  });
});

afterEach(() => {
  consoleSpies.splice(0).forEach(spy => spy.mockRestore());
  const printed = unexpectedErrors;
  unexpectedErrors = [];
  if (printed.length > 0) {
    throw new Error(
      `console.error was printed ${printed.length} time(s):\n- ${printed.join('\n- ')}`,
    );
  }
});
