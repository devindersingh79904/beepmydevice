/** QUAL-019: load-on-mount state, with stale answers dropped. */

import {act, renderHook, waitFor} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {useResource} from '@/hooks/useResource';

describe('useResource', () => {
  it('loads on mount and marks itself loaded', async () => {
    const load = vi.fn(async () => ['a']);
    const {result} = renderHook(() => useResource(load, [] as string[], vi.fn()));

    expect(result.current.loaded).toBe(false);
    await waitFor(() => expect(result.current.data).toEqual(['a']));
    expect(result.current.loaded).toBe(true);
  });

  it('keeps the initial value and reports a failure', async () => {
    const onError = vi.fn();
    const load = vi.fn(async (): Promise<string[]> => {
      throw new Error('down');
    });
    const {result} = renderHook(() => useResource(load, ['initial'], onError));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.data).toEqual(['initial']);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('drops an answer that arrives after a newer load started', async () => {
    const resolvers: ((value: string) => void)[] = [];
    const load = vi.fn(() => new Promise<string>(resolve => resolvers.push(resolve)));
    const {result} = renderHook(() => useResource(load, 'none', vi.fn()));

    act(() => {
      void result.current.reload();
    });
    await act(async () => {
      resolvers[1]?.('second');
    });
    await act(async () => {
      resolvers[0]?.('first');
    });

    expect(result.current.data).toBe('second');
  });

  it('does not load while disabled', () => {
    const load = vi.fn(async () => 'x');
    renderHook(() => useResource(load, 'none', vi.fn(), false));

    expect(load).not.toHaveBeenCalled();
  });
});
