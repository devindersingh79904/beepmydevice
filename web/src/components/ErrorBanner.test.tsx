/** FE-009: every banner closes itself after five seconds, whoever owns its errors. */

import {act, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

import {COMMON_STRINGS} from '@/constants/strings';

import {ErrorBanner, errorsSignature} from '@/components/primitives';
import type {ApiError} from '@/types/api';
import {BANNER_AUTO_DISMISS_MS} from '@/utils/constants';

const FIRST: ApiError = {code: 'SYS_001', message: 'Could not reach the server.'};
const SECOND: ApiError = {code: 'DEVICE_001', message: 'Device not found', field: 'device_id'};

describe('ErrorBanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders every error with its code', () => {
    render(<ErrorBanner errors={[FIRST, SECOND]} />);

    const banner = screen.getByRole('alert');
    expect(banner).toHaveTextContent('Could not reach the server. (SYS_001)');
    expect(banner).toHaveTextContent('Device not found (DEVICE_001)');
  });

  it('closes itself after five seconds even with no owner to clear it', () => {
    render(<ErrorBanner errors={[FIRST]} />);

    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS - 1);
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('tells its owner when it closes', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner errors={[FIRST]} onDismiss={onDismiss} />);

    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('can always be dismissed by hand', () => {
    render(<ErrorBanner errors={[FIRST]} />);

    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.DISMISS}));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('stays closed when its owner re-renders the same errors in a new array', () => {
    const {rerender} = render(<ErrorBanner errors={[FIRST]} />);
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(<ErrorBanner errors={[{...FIRST}]} />);

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not restart its timer when re-rendered with an equal array', () => {
    const onDismiss = vi.fn();
    const {rerender} = render(<ErrorBanner errors={[FIRST]} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS - 1);
    });

    rerender(<ErrorBanner errors={[{...FIRST}]} onDismiss={onDismiss} />);
    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the same errors again once the list was emptied in between', () => {
    const {rerender} = render(<ErrorBanner errors={[FIRST]} />);
    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.DISMISS}));
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(<ErrorBanner errors={[]} />);
    rerender(<ErrorBanner errors={[FIRST]} />);

    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('shows different errors at once, even while closed', () => {
    const {rerender} = render(<ErrorBanner errors={[FIRST]} />);
    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.DISMISS}));

    rerender(<ErrorBanner errors={[SECOND]} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Device not found');
  });

  it('shows errors closed earlier again when they come back after others (A, B, A)', () => {
    const {rerender} = render(<ErrorBanner errors={[FIRST]} />);
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });
    expect(screen.queryByRole('alert')).toBeNull();

    rerender(<ErrorBanner errors={[SECOND]} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Device not found');
    rerender(<ErrorBanner errors={[FIRST]} />);

    expect(screen.getByRole('alert')).toHaveTextContent('Could not reach the server.');
  });

  it('shows the same errors again after an auto-close once the list was emptied', () => {
    const {rerender} = render(<ErrorBanner errors={[FIRST]} />);
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });

    rerender(<ErrorBanner errors={[]} />);
    rerender(<ErrorBanner errors={[FIRST]} />);

    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('reports a hand dismissal once, not again when the timer would have fired', () => {
    const onDismiss = vi.fn();
    render(<ErrorBanner errors={[FIRST]} onDismiss={onDismiss} />);

    fireEvent.click(screen.getByRole('button', {name: COMMON_STRINGS.DISMISS}));
    act(() => {
      vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS);
    });

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('errorsSignature', () => {
  it('is equal for equal content and differs when any part differs', () => {
    expect(errorsSignature([FIRST, SECOND])).toBe(errorsSignature([{...FIRST}, {...SECOND}]));
    expect(errorsSignature([FIRST])).not.toBe(errorsSignature([{...FIRST, field: 'x'}]));
    expect(errorsSignature([FIRST, SECOND])).not.toBe(errorsSignature([SECOND, FIRST]));
    expect(errorsSignature([])).toBe('');
  });
});
