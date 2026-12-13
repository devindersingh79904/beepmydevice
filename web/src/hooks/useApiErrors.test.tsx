/** The error-display contract (FE-010): only VAL_* goes under a field, and nothing is dropped. */

import {act, fireEvent, render, renderHook, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {ErrorBanner} from '@/components/primitives';
import type {ApiError} from '@/types/api';
import {BANNER_AUTO_DISMISS_MS} from '@/utils/constants';

import {findFieldError, partitionErrors, useApiErrors} from './useApiErrors';

const WEAK: ApiError = {code: 'VAL_004', message: 'Too weak', field: 'new_password'};
const GONE: ApiError = {code: 'DEVICE_001', message: 'Device not found', field: 'device_id'};
const WRONG: ApiError = {code: 'AUTH_001', message: 'Wrong password', field: 'current_password'};
const EXPIRED: ApiError = {code: 'AUTH_002', message: 'Expired'};

describe('partitionErrors', () => {
  it('puts a VAL_* error on a drawn field under that field', () => {
    expect(partitionErrors([WEAK], ['new_password'])).toEqual({
      banner: [],
      fields: {new_password: 'Too weak'},
    });
  });

  it('sends a non-VAL error to the banner even when it names a field', () => {
    expect(partitionErrors([GONE, WRONG], ['device_id', 'current_password'])).toEqual({
      banner: [GONE, WRONG],
      fields: {},
    });
  });

  it('sends a VAL_* error on a field the screen does not draw to the banner', () => {
    expect(partitionErrors([WEAK], [])).toEqual({banner: [WEAK], fields: {}});
  });
});

describe('useApiErrors', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders every captured error, not just the first', () => {
    const {result} = renderHook(() => useApiErrors());

    act(() => result.current.capture([GONE, WRONG, WEAK]));

    expect(result.current.banner).toEqual([GONE, WRONG, WEAK]);
  });

  it('drops only the session-ending errors the interceptor already acted on', () => {
    const {result} = renderHook(() => useApiErrors());

    act(() => result.current.capture([EXPIRED, WRONG]));

    expect(result.current.banner).toEqual([WRONG]);
  });

  it('keeps session-ending errors where asked to', () => {
    const {result} = renderHook(() => useApiErrors({showAuthErrors: true}));

    act(() => result.current.capture([EXPIRED]));

    expect(result.current.banner).toEqual([EXPIRED]);
  });

  it('dismisses the banner and keeps the field errors until the next submit', () => {
    const {result} = renderHook(() => useApiErrors({fields: ['new_password']}));

    act(() => result.current.capture([GONE, WEAK]));
    expect(result.current.banner).toEqual([GONE]);

    act(() => result.current.dismissBanner());

    expect(result.current.banner).toEqual([]);
    expect(result.current.fields).toEqual({new_password: 'Too weak'});

    act(() => result.current.clear());

    expect(result.current.fields).toEqual({});
  });

  it('leaves the timing to the banner: nothing closes by itself in the hook', () => {
    const {result} = renderHook(() => useApiErrors());

    act(() => result.current.capture([GONE]));
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS * 2);
    });

    expect(result.current.banner).toEqual([GONE]);
  });
});

describe('useApiErrors with its ErrorBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A form as every screen wires it: the banner's onDismiss is dismissBanner. */
  function Form({thrown}: {thrown: ApiError[]}): ReactElement {
    const errors = useApiErrors({fields: ['new_password']});
    return (
      <>
        <button type="button" onClick={() => errors.capture(thrown)}>
          Submit
        </button>
        <ErrorBanner errors={errors.banner} onDismiss={errors.dismissBanner} />
        {errors.fields.new_password !== undefined && <p>{errors.fields.new_password}</p>}
      </>
    );
  }

  it('auto-closes the banner after five seconds and leaves the field error showing', () => {
    render(<Form thrown={[GONE, WEAK]} />);
    fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
    expect(screen.getByRole('alert')).toHaveTextContent('Device not found');

    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Too weak')).toBeInTheDocument();
  });

  it('shows the same failure again on the next submit', () => {
    render(<Form thrown={[GONE]} />);
    fireEvent.click(screen.getByRole('button', {name: 'Submit'}));
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(screen.getByRole('button', {name: 'Submit'}));

    expect(screen.getByRole('alert')).toHaveTextContent('Device not found');
  });
});

describe('findFieldError', () => {
  it('finds the error naming a field, whatever its code', () => {
    const stale: ApiError = {code: 'AUTH_003', message: 'Link expired', field: 'token'};

    expect(findFieldError([GONE, stale], 'token')).toEqual(stale);
    expect(findFieldError(new Error('boom'), 'token')).toBeUndefined();
  });
});
