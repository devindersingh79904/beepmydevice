"""Rate limits as FastAPI dependencies; the counting lives in ``src.utils.rate_limit``.

Exceeding a limit answers 429 with ``RATE_001`` and a ``Retry-After`` header.
"""

from collections.abc import Awaitable, Callable

from fastapi import HTTPException, Request, status

from src.utils.constants import RETRY_AFTER_HEADER, ErrorCode, RateLimit
from src.utils.logger import get_logger
from src.utils.rate_limit import RateLimiter
from src.utils.responses import single_error_response

logger = get_logger("rate_limit")

# One per process; see the single-worker note in src.utils.rate_limit.
limiter = RateLimiter()

UNKNOWN_CLIENT = "unknown"


def client_ip(request: Request) -> str:
    """The caller's address as uvicorn reports it (proxy headers from trusted proxies)."""
    return request.client.host if request.client is not None else UNKNOWN_CLIENT


def too_many_requests(retry_after: int) -> HTTPException:
    """429 RATE_001 telling the client how many seconds to wait."""
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=single_error_response(
            ErrorCode.TOO_MANY_REQUESTS, status.HTTP_429_TOO_MANY_REQUESTS
        ),
        headers={RETRY_AFTER_HEADER: str(retry_after)},
    )


def enforce(rule: RateLimit, key: str) -> None:
    """Count one request under ``rule`` for ``key``.

    Raises:
        HTTPException: 429 RATE_001 when the limit is already reached.
    """
    wait = limiter.hit(rule, key)
    if wait:
        logger.warning(f"Rate limit {rule.name} reached; retry in {wait}s")
        raise too_many_requests(wait)


def require_allowance(rule: RateLimit, key: str) -> None:
    """Refuse without counting when ``key`` has used up ``rule`` (failures counted elsewhere).

    Raises:
        HTTPException: 429 RATE_001 when the limit is already reached.
    """
    wait = limiter.retry_after(rule, key)
    if wait:
        logger.warning(f"Rate limit {rule.name} reached; retry in {wait}s")
        raise too_many_requests(wait)


def limit_by_ip(rule: RateLimit) -> Callable[[Request], Awaitable[None]]:
    """A dependency counting each request against ``rule`` per client address."""

    async def dependency(request: Request) -> None:
        enforce(rule, client_ip(request))

    return dependency
