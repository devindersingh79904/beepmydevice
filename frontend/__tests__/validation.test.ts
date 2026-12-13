import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
} from '../src/utils/constants';
import {isValidEmail, isValidPassword} from '../src/utils/validation';

describe('isValidEmail', () => {
  it.each(['a@b.co', 'first.last@example.com', '  padded@example.com  '])(
    'accepts %p',
    email => {
      expect(isValidEmail(email)).toBe(true);
    },
  );

  it.each([
    '',
    'plain',
    'no-at.example.com',
    'no-dot@example',
    'two@@example.com',
    'spa ce@example.com',
    '@example.com',
  ])('rejects %p', email => {
    expect(isValidEmail(email)).toBe(false);
  });
});

describe('isValidPassword', () => {
  it('rejects one past the maximum the server accepts', () => {
    expect(isValidPassword('x'.repeat(MAX_PASSWORD_LENGTH))).toBe(true);
    expect(isValidPassword('x'.repeat(MAX_PASSWORD_LENGTH + 1))).toBe(false);
  });

  it('accepts exactly the minimum length', () => {
    expect(isValidPassword('x'.repeat(MIN_PASSWORD_LENGTH))).toBe(true);
  });

  it('rejects one short of the minimum, and empty', () => {
    expect(isValidPassword('x'.repeat(MIN_PASSWORD_LENGTH - 1))).toBe(false);
    expect(isValidPassword('')).toBe(false);
  });
});
