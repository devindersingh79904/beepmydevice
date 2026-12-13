/** The root error boundary: fallback, reload, and a log line. */

import {fireEvent, render, screen} from '@testing-library/react';
import type {ReactElement} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';

import {ERROR_BOUNDARY_STRINGS} from '@/constants/strings';

import {ErrorBoundary} from '@/components/ErrorBoundary';

function Broken(): ReactElement {
  throw new Error('render failed');
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('renders its children when nothing throws', () => {
    render(
      <ErrorBoundary>
        <p>fine</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('shows the fallback, logs the error, and reloads on request', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onReload = vi.fn();

    render(
      <ErrorBoundary onReload={onReload}>
        <Broken />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('heading', {name: ERROR_BOUNDARY_STRINGS.TITLE})).toBeInTheDocument();
    expect(
      consoleError.mock.calls.some(call => String(call[0]).includes('[error-boundary] Unhandled render error')),
    ).toBe(true);

    fireEvent.click(screen.getByRole('button', {name: ERROR_BOUNDARY_STRINGS.RELOAD}));
    expect(onReload).toHaveBeenCalledTimes(1);
  });
});
