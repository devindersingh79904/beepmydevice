/** QUAL-019: one busy/try/catch for every write. */

import {act, renderHook} from '@testing-library/react';
import {describe, expect, it, vi} from 'vitest';

import {useAsyncAction} from '@/hooks/useAsyncAction';

describe('useAsyncAction', () => {
  it('is busy while the call runs and resolves true when it succeeds', async () => {
    const onError = vi.fn();
    const {result} = renderHook(() => useAsyncAction(onError));
    let finish: () => void = () => undefined;
    let outcome: Promise<boolean> = Promise.resolve(false);

    act(() => {
      outcome = result.current.run(() => new Promise<void>(resolve => (finish = resolve)));
    });
    expect(result.current.busy).toBe(true);

    await act(async () => {
      finish();
      await outcome;
    });
    expect(await outcome).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a failure, resolves false and never rejects', async () => {
    const onError = vi.fn();
    const {result} = renderHook(() => useAsyncAction(onError));
    const refusal = [{code: 'SYS_001', message: 'Internal error'}];

    let outcome = true;
    await act(async () => {
      outcome = await result.current.run(() => Promise.reject(refusal));
    });

    expect(outcome).toBe(false);
    expect(onError).toHaveBeenCalledWith(refusal);
    expect(result.current.busy).toBe(false);
  });

  it('does not report a failure that settles after unmount', async () => {
    const onError = vi.fn();
    const {result, unmount} = renderHook(() => useAsyncAction(onError));
    let fail: (reason: unknown) => void = () => undefined;
    let outcome: Promise<boolean> = Promise.resolve(true);

    act(() => {
      outcome = result.current.run(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    });
    unmount();
    fail(new Error('too late'));

    expect(await outcome).toBe(false);
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports to the latest onError without a new run function', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const {result, rerender} = renderHook(({onError}) => useAsyncAction(onError), {
      initialProps: {onError: first},
    });
    const run = result.current.run;

    rerender({onError: second});
    await act(async () => {
      await result.current.run(() => Promise.reject(new Error('no')));
    });

    expect(result.current.run).toBe(run);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalled();
  });
});
