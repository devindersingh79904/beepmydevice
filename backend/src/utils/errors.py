"""The one way a route fails: an HTTPException carrying the standard error envelope.

Routes translate domain exceptions into these; ``main.http_exception_handler``
returns the envelope as built (QUAL-006).
"""

from fastapi import HTTPException

from src.utils.constants import ErrorCode
from src.utils.responses import single_error_response


def api_error(
    code: ErrorCode,
    status_code: int,
    *,
    field: str | None = None,
    message: str | None = None,
    headers: dict[str, str] | None = None,
) -> HTTPException:
    """Build a failure with one error entry.

    Args:
        code: The error code from the public vocabulary.
        status_code: The HTTP status, repeated inside the envelope.
        field: The request field it concerns, for a form to highlight.
        message: Overrides the code's default text in ``ERROR_MESSAGES``.
        headers: Extra response headers, e.g. ``Retry-After`` on a 429.
    """
    return HTTPException(
        status_code=status_code,
        detail=single_error_response(code, status_code, field=field, message=message),
        headers=headers,
    )
