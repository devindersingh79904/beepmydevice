"""Helpers for keeping blocking work off the event loop.

SQLAlchemy sync sessions, bcrypt and the push SDKs all block; never call them bare
from an ``async def`` -- wrap them in ``run_blocking``.
"""

import asyncio
from collections.abc import Callable
from functools import partial
from typing import ParamSpec, TypeVar

from anyio import to_thread

P = ParamSpec("P")
T = TypeVar("T")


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
