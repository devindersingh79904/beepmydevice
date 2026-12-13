"""Request/response logging and correlation-ID propagation."""

import time
import uuid

from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response

from src.utils.constants import CORRELATION_ID_HEADER, SLOW_REQUEST_THRESHOLD_MS
from src.utils.logger import get_logger, set_correlation_id

logger = get_logger("api")

MILLISECONDS_PER_SECOND = 1000


class LoggingMiddleware(BaseHTTPMiddleware):
    """Binds a correlation ID to the request and logs both sides of it."""

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        """Log and time the request, generating a correlation ID if absent."""
        correlation_id = request.headers.get(CORRELATION_ID_HEADER) or str(uuid.uuid4())
        set_correlation_id(correlation_id)

        logger.info(f"--> {request.method} {request.url.path}")
        started = time.perf_counter()

        try:
            response = await call_next(request)
        except Exception:
            duration_ms = (time.perf_counter() - started) * MILLISECONDS_PER_SECOND
            # main.py turns this into SYS_001; log the timing so it is not lost.
            logger.error(
                f"<-- {request.method} {request.url.path} raised after {duration_ms:.1f}ms"
            )
            raise

        _log_response(request, response, started)
        response.headers[CORRELATION_ID_HEADER] = correlation_id
        return response


def _log_response(request: Request, response: Response, started: float) -> None:
    """One line per response, at WARNING when slower than SLOW_REQUEST_THRESHOLD_MS."""
    duration_ms = (time.perf_counter() - started) * MILLISECONDS_PER_SECOND
    message = (
        f"<-- {request.method} {request.url.path} {response.status_code} in {duration_ms:.1f}ms"
    )
    if duration_ms > SLOW_REQUEST_THRESHOLD_MS:
        logger.warning(f"{message} (slow)")
    else:
        logger.info(message)
