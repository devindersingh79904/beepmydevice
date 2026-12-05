/** The registration/refresh serialiser, mirrored from the mobile app. */

import {describe, expect, it} from 'vitest';

import {coalesce, createMutex} from '@/utils/serial';

describe('serial', () => {
  it('runs tasks one at a time, in order, past a failure', async () => {
    const mutex = createMutex();
    const order: string[] = [];
    const slow = mutex(async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      order.push('first');
      throw new Error('boom');
    });
    const second = mutex(async () => {
      order.push('second');
      return 2;
    });

    await expect(slow).rejects.toThrow('boom');
    await expect(second).resolves.toBe(2);
    expect(order).toEqual(['first', 'second']);
  });

  it('queues one rerun for every call made while a run is out, and drops none', async () => {
    let runs = 0;
    let release: () => void = () => undefined;
    const run = coalesce(async () => {
      runs += 1;
      if (runs === 1) {
        await new Promise<void>(resolve => {
          release = resolve;
        });
      }
    });

    const first = run();
    await Promise.resolve();
    const second = run();
    const third = run();
    expect(second).toBe(third);
    release();
    await Promise.all([first, second, third]);

    expect(runs).toBe(2);
  });
});
