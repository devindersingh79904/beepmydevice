/**
 * Running async work one call at a time, without dropping any call.
 * Mirrored in frontend/src/utils/serial.ts; change both together.
 */

/** A lock: tasks run one at a time, in the order they were handed in. */
export type Mutex = <T>(task: () => Promise<T>) => Promise<T>;

export function createMutex(): Mutex {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    // A failed task must not block the ones queued behind it.
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

/**
 * Wraps a task so a call made while it runs queues exactly one more run,
 * shared by every caller who asked in the meantime. Never dropped (the last
 * request always runs after the latest change), never piled up.
 */
export function coalesce(
  task: () => Promise<void>,
  mutex: Mutex = createMutex(),
): () => Promise<void> {
  let queued: Promise<void> | null = null;
  return (): Promise<void> => {
    if (queued === null) {
      queued = mutex(async () => {
        queued = null;
        await task();
      });
    }
    return queued;
  };
}
