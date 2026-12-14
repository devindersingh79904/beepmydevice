"""Sliding-window rate limiting held in process memory (SEC-002).

Correct only while the API runs a single worker, like the WebSocket registry:
each worker would count separately. Redis replaces this in Phase 2. Called
only from the event loop, so it needs no lock.
"""

import math
import time
from collections import OrderedDict, deque
from collections.abc import Callable
from typing import Protocol

from src.utils.constants import RATE_LIMIT_MAX_KEYS_PER_LIMIT, RateLimit


class RateLimitBackend(Protocol):
    """Shared counter backend (e.g. Redis) for multi-worker rate limiting."""

    def hit(self, rule_name: str, key: str, limit: int, window_seconds: int) -> int:
        """Count one hit and return 0 if allowed, else retry-after seconds."""

    def clear(self, rule_name: str, key: str) -> None:
        """Clear counters for ``rule_name`` and ``key``."""


class RateLimiter:
    """Counts events per key within each limit's window, in bounded memory (SEC-020).

    One table per limit, ordered by when each key last counted an event. Every
    event of a limit expires the same window after it happens, so that order is
    also the order in which keys fall wholly silent: expired keys are dropped
    from the front, a few per call, never by scanning the table. Past
    RATE_LIMIT_MAX_KEYS_PER_LIMIT live keys the least recently counted is
    evicted (it loses its count), so a flood of fresh addresses costs memory
    in proportion to the cap, not to the flood.
    """

    def __init__(
        self,
        clock: Callable[[], float] = time.monotonic,
        backend: RateLimitBackend | None = None,
    ) -> None:
        """Start empty; ``clock`` and ``backend`` are injectable for tests and Redis."""
        self._clock = clock
        self._backend = backend
        self._tables: dict[str, OrderedDict[str, deque[float]]] = {}

    def retry_after(self, rule: RateLimit, key: str) -> int:
        """Seconds until one more event is allowed under ``rule``; 0 if it is now."""
        events = self._live(rule, key)
        if len(events) < rule.limit:
            return 0
        return max(1, math.ceil(events[0] - self._clock()))

    def hit(self, rule: RateLimit, key: str) -> int:
        """Count one event if allowed, returning 0; otherwise the seconds to wait."""
        if self._backend is not None:
            return self._backend.hit(rule.name, key, rule.limit, rule.window_seconds)
        wait = self.retry_after(rule, key)
        if wait == 0:
            self.record(rule, key)
        return wait

    def record(self, rule: RateLimit, key: str) -> None:
        """Count one event whether or not it was allowed (a failed sign-in, say)."""
        table = self._tables.setdefault(rule.name, OrderedDict())
        self._drop_expired(table)
        events = table.pop(key, None) or deque()
        events.append(self._clock() + rule.window_seconds)
        table[key] = events  # now the most recently counted
        while len(table) > RATE_LIMIT_MAX_KEYS_PER_LIMIT:
            table.popitem(last=False)

    def clear(self, rule: RateLimit, key: str) -> None:
        """Forget a key's events under ``rule``, e.g. failures after a good sign-in."""
        if self._backend is not None:
            self._backend.clear(rule.name, key)
            return
        self._tables.get(rule.name, OrderedDict()).pop(key, None)

    def reset(self) -> None:
        """Forget everything."""
        self._tables.clear()

    def tracked_keys(self, rule: RateLimit) -> list[str]:
        """The keys ``rule`` holds counts for, least recently counted first."""
        return list(self._tables.get(rule.name, OrderedDict()))

    def _live(self, rule: RateLimit, key: str) -> deque[float]:
        """The key's unexpired events under ``rule``, dropping the rest."""
        events = self._tables.get(rule.name, OrderedDict()).get(key, deque())
        now = self._clock()
        while events and events[0] <= now:
            events.popleft()
        return events

    def _drop_expired(self, table: OrderedDict[str, deque[float]]) -> None:
        """Drop keys from the front whose last event has expired; stop at the first live one.

        Amortised constant time: each key is dropped at most once per time it
        was counted.
        """
        now = self._clock()
        while table:
            oldest = next(iter(table.values()))
            if oldest and oldest[-1] > now:
                return
            table.popitem(last=False)


class IntervalGate:
    """Lets one recurring job through at most once per interval (in process memory).

    The first call is always let through, so a job gated this way still runs
    soon after the process starts. The interval starts only when the job
    reports success with :meth:`done`: a run that failed (a database restart)
    is let through again on the next call, not an interval later.
    """

    def __init__(
        self, interval_seconds: float, clock: Callable[[], float] = time.monotonic
    ) -> None:
        """Gate at ``interval_seconds``; ``clock`` is injectable so tests can move time."""
        self._interval = interval_seconds
        self._clock = clock
        self._last: float | None = None

    def due(self) -> bool:
        """True when the job may run now; asking changes nothing."""
        return self._last is None or self._clock() - self._last >= self._interval

    def done(self) -> None:
        """The job succeeded: hold it back for one interval from now."""
        self._last = self._clock()
