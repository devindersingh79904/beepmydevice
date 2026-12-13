"""FastAPI application entry point (``uvicorn src.main:app --reload``)."""

import asyncio
from contextlib import asynccontextmanager, suppress
from collections.abc import AsyncGenerator
from typing import Any

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.utils import get_openapi
from fastapi.responses import JSONResponse

from src.config import settings
from src.middleware.logging_middleware import LoggingMiddleware
from src.routes import alerts, auth, devices, networks, websocket
from src.utils.constants import ErrorCode
from src.utils.logger import get_logger, log_exception
from src.utils.responses import build_error, error_response, single_error_response

logger = get_logger("main")


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    """Log startup and shutdown, and run the periodic tasks in between (BE-012, SEC-015)."""
    logger.info(f"Starting BeepMyDevice API in {settings.ENVIRONMENT.value} mode")
    sweep = asyncio.create_task(websocket.run_periodic_tasks())
    yield
    sweep.cancel()
    with suppress(asyncio.CancelledError):
        await sweep
    logger.info("Shutting down BeepMyDevice API")


app = FastAPI(
    title="BeepMyDevice API",
    description="WiFi-based cross-account device alert system",
    version="1.0.0",
    lifespan=lifespan,
    # Development and test only; ENVIRONMENT admits no other value.
    docs_url="/docs" if not settings.is_production else None,
    redoc_url="/redoc" if not settings.is_production else None,
    # Must be gated separately, or the spec stays public in production.
    openapi_url="/openapi.json" if not settings.is_production else None,
)

# Auth is a plain dependency, not a FastAPI security class, so Swagger's
# Authorize button needs this scheme declared by hand.
_BEARER_SCHEME = {
    "BearerAuth": {
        "type": "http",
        "scheme": "bearer",
        "bearerFormat": "JWT",
        "description": (
            "Paste the `token` returned by POST /auth/login, /auth/register or /auth/refresh. "
            "A guest device token is accepted only at the heartbeat endpoint."
        ),
    }
}


def custom_openapi() -> dict[str, Any]:
    """Return the cached OpenAPI schema with the bearer scheme applied globally."""
    if app.openapi_schema is not None:
        return app.openapi_schema

    schema = get_openapi(
        title=app.title,
        version=app.version,
        description=app.description,
        routes=app.routes,
    )
    schema.setdefault("components", {})["securitySchemes"] = _BEARER_SCHEME
    schema["security"] = [{"BearerAuth": []}]

    # Token optional on /devices/register: its presence decides owned vs guest.
    public = {
        ("/auth/register", "post"),
        ("/auth/login", "post"),
        ("/auth/refresh", "post"),
        ("/auth/forgot-password", "post"),
        ("/auth/reset-password", "post"),
        ("/devices/register", "post"),
        ("/health", "get"),
    }
    for path, method in public:
        operation = schema.get("paths", {}).get(path, {}).get(method)
        if operation is not None:
            operation["security"] = []

    app.openapi_schema = schema
    return app.openapi_schema


app.openapi = custom_openapi  # type: ignore[method-assign]

# Logging is added last so it wraps CORS and sees the final status code.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    # Bearer tokens travel in a header, never a cookie, so no browser credentials.
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(LoggingMiddleware)

app.include_router(auth.router)
app.include_router(devices.router)
app.include_router(alerts.router)
app.include_router(networks.router)
app.include_router(websocket.router)


_MISSING_ERROR_TYPES = {"missing", "value_error.missing"}
# On a password field these mean "too weak", not a format error.
_LENGTH_ERROR_TYPES = {"string_too_short", "string_too_long"}


def _validation_code(field: str | None, error_type: str) -> ErrorCode:
    """Map one Pydantic failure onto the project's error vocabulary."""
    if error_type in _MISSING_ERROR_TYPES:
        return ErrorCode.MISSING_REQUIRED_FIELD
    if field == "email":
        return ErrorCode.INVALID_EMAIL_FORMAT
    # Suffix match also covers new_password and current_password.
    if field is not None and field.endswith("password") and error_type in _LENGTH_ERROR_TYPES:
        return ErrorCode.PASSWORD_TOO_WEAK
    if field == "device_type":
        return ErrorCode.INVALID_DEVICE_TYPE
    return ErrorCode.INVALID_FIELD_FORMAT


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Convert every Pydantic validation failure into the standard error envelope."""
    errors = []
    for failure in exc.errors():
        location = [part for part in failure.get("loc", ()) if part != "body"]
        field = ".".join(str(part) for part in location) or None
        code = _validation_code(field, str(failure.get("type", "")))
        errors.append(build_error(code, field=field, message=failure.get("msg")))

    logger.info(
        f"Validation failed for {request.method} {request.url.path}: {len(errors)} field(s)"
    )
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        content=error_response(errors, status.HTTP_422_UNPROCESSABLE_CONTENT),
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(
    request: Request, exc: HTTPException  # pylint: disable=unused-argument
) -> JSONResponse:
    """Return the envelope routes already built, or wrap a plain detail in one."""
    # Headers carry Retry-After on a 429 (SEC-002).
    headers = getattr(exc, "headers", None)
    if isinstance(exc.detail, dict) and "success" in exc.detail:
        return JSONResponse(status_code=exc.status_code, content=exc.detail, headers=headers)

    code = (
        ErrorCode.UNAUTHORIZED
        if exc.status_code in {status.HTTP_401_UNAUTHORIZED, status.HTTP_403_FORBIDDEN}
        else ErrorCode.INTERNAL_ERROR
    )
    return JSONResponse(
        status_code=exc.status_code,
        content=single_error_response(code, exc.status_code, message=str(exc.detail)),
        headers=headers,
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(
    request: Request, exc: Exception  # pylint: disable=unused-argument
) -> JSONResponse:
    """Log the traceback and return a generic SYS_001; no details reach the client."""
    log_exception(
        logger,
        "Unhandled exception",
        method=request.method,
        path=request.url.path,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=single_error_response(
            ErrorCode.INTERNAL_ERROR, status.HTTP_500_INTERNAL_SERVER_ERROR
        ),
    )


@app.api_route("/health", methods=["GET", "HEAD"], tags=["Health"])
async def health_check() -> dict[str, Any]:
    """Liveness probe for the load balancer and uptime monitoring.

    The one route outside the response envelope (BE-022): probes match on this
    fixed body. HEAD is answered too, for monitors that use it, and the body
    names no environment (DEP-013).
    """
    return {"status": "ok"}
