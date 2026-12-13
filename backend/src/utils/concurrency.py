"""Helpers for keeping blocking work off the event loop.

SQLAlchemy sync sessions, bcrypt and the push SDKs all block; never call them bare
from an ``async def`` -- wrap them in ``run_blocking``.
"""

import asyncio
from collections.abc import Callable
from functools import partial
from typing import ParamSpec, TypeVar

from anyio import to_thread

from src.utils.logger import get_logger, log_exception

P = ParamSpec("P")
T = TypeVar("T")

_logger = get_logger("concurrency")


async def run_blocking(func: Callable[P, T], *args: P.args, **kwargs: P.kwargs) -> T:
    """Run a blocking callable in a worker thread and await its result.

    Args:
        func: Synchronous callable to run off the event loop.
        *args: Positional arguments for ``func``.
        **kwargs: Keyword arguments for ``func``.

    Returns:
        Whatever ``func`` returns.
    """
    # anyio's run_sync takes positional arguments only; partial keeps keyword support.
    return await to_thread.run_sync(partial(func, *args, **kwargs))


async def run_blocking_within(
    seconds: float, func: Callable[P, T], *args: P.args, **kwargs: P.kwargs
) -> T:
    """Like :func:`run_blocking`, but stop waiting after ``seconds``.

    The worker thread cannot be interrupted: on timeout it is abandoned and
    runs to completion on its own, its result discarded. Plain
    ``run_blocking`` would not do -- anyio defers cancellation until the
    thread returns, so a timeout around it waits for the thread anyway.

    Raises:
        TimeoutError: ``func`` did not return within ``seconds``.
    """
    job = partial(func, *args, **kwargs)
    return await asyncio.wait_for(to_thread.run_sync(job, abandon_on_cancel=True), seconds)


async def gather_with_limit(
    tasks: list[Callable[[], T]],
    max_concurrent: int,
) -> list[T]:
    """Run tasks concurrently with a ceiling on how many run at once.

    Args:
        tasks: Zero-argument callables to run.
        max_concurrent: Maximum number in flight at any moment.

    Returns:
        Results in the same order as ``tasks``.
    """
    if not tasks:
        return []

    semaphore = asyncio.Semaphore(max_concurrent)

    async def run_one(task: Callable[[], T]) -> T:
        async with semaphore:
            return await run_blocking(task)

    return await asyncio.gather(*(run_one(task) for task in tasks))


class DetachedWork:
    """Blocking jobs that run after the response, detached from every request (SEC-007).

    Unlike a Starlette background task, which runs inside the request cycle and
    so delays the next request on the same keep-alive connection, a job here is
    an event-loop task of its own: the connection is free the moment the
    response is sent. References are kept until each job ends, so none is
    garbage-collected mid-flight, and a failure is logged, never raised.
    In process memory, like the WebSocket registry: one worker (Phase 2: a queue).
    """

    def __init__(self) -> None:
        """Start with no jobs in flight."""
        self._tasks: set[asyncio.Task[None]] = set()

    @property
    def pending(self) -> int:
        """How many jobs are still running."""
        return len(self._tasks)

    def start(
        self, label: str, func: Callable[P, object], *args: P.args, **kwargs: P.kwargs
    ) -> None:
        """Run ``func`` in a worker thread without waiting for it; call from the event loop."""
        task = asyncio.create_task(self._run(label, partial(func, *args, **kwargs)))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def drain(self, timeout_seconds: float) -> None:
        """Wait up to ``timeout_seconds`` for the jobs in flight, e.g. at shutdown."""
        if self._tasks:
            await asyncio.wait(set(self._tasks), timeout=timeout_seconds)

    @staticmethod
    async def _run(label: str, job: Callable[[], object]) -> None:
        """Run one job off the event loop; log its failure instead of raising it."""
        try:
            await run_blocking(job)
        except Exception:  # pylint: disable=broad-exception-caught
            log_exception(_logger, f"Detached job {label} failed")


# One per process; the lifespan drains it at shutdown.
detached_work = DetachedWork()
