"""Structured logging; the correlation ID rides a ContextVar, never an argument."""

import logging
import sys
import time
from logging.handlers import RotatingFileHandler
from contextvars import ContextVar
from pathlib import Path
from typing import Any

from src.config import settings
from src.utils.constants import (
    LOG_DATE_FORMAT,
    LOG_FILE_BACKUP_COUNT,
    LOG_FILE_MAX_BYTES,
    LOG_FORMAT,
    LOG_ROLLOVER_RETRY_SECONDS,
    NO_CORRELATION_ID,
)

# Set by LoggingMiddleware at the start of each request; read by the filter below.
correlation_id_var: ContextVar[str] = ContextVar("correlation_id", default=NO_CORRELATION_ID)


class CorrelationIdFilter(logging.Filter):  # pylint: disable=too-few-public-methods
    """Injects the ambient correlation ID and service name into every record."""

    def __init__(self, service_name: str) -> None:
        super().__init__()
        self._service_name = service_name

    def filter(self, record: logging.LogRecord) -> bool:
        record.correlation_id = correlation_id_var.get()
        # A caller may override the service per-record via extra={"service": ...}.
        if not hasattr(record, "service"):
            record.service = self._service_name
        return True


def set_correlation_id(correlation_id: str) -> None:
    """Bind a correlation ID to the current execution context."""
    correlation_id_var.set(correlation_id)


def get_correlation_id() -> str:
    """Return the correlation ID bound to the current execution context."""
    return correlation_id_var.get()


def get_logger(service_name: str) -> logging.Logger:
    """Return a logger that stamps every record with the standard fields.

    Args:
        service_name: Short name of the emitting component, e.g. ``auth_service``.

    Returns:
        A configured logger; repeated calls do not add duplicate handlers.
    """
    logger = logging.getLogger(service_name)
    if logger.handlers:
        return logger

    logger.setLevel(settings.LOG_LEVEL.upper())
    # On the logger, not a handler: the file handler is shared by every
    # logger, and the service name this filter stamps differs per logger.
    logger.addFilter(CorrelationIdFilter(service_name))
    _attach_handlers(logger)
    logger.propagate = False
    return logger


def _attach_handlers(logger: logging.Logger) -> None:
    """Stdout always; a rotating file too when LOG_FILE_PATH is set."""
    formatter = logging.Formatter(fmt=LOG_FORMAT, datefmt=LOG_DATE_FORMAT)
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setFormatter(formatter)
    logger.addHandler(console_handler)
    if settings.LOG_FILE_PATH:
        file_handler = build_file_handler(Path(settings.LOG_FILE_PATH))
        file_handler.setFormatter(formatter)
        logger.addHandler(file_handler)


class TolerantRotatingFileHandler(RotatingFileHandler):
    """A rotating file that keeps logging when the rotation itself fails (R-013).

    On Windows a file another process holds open cannot be renamed (WinError
    32): pytest, a dev server and the seed script share one LOG_FILE_PATH. The
    stock handler then prints a traceback for every record. This one writes one
    line to stderr the first time, carries on in the current file, and tries
    again, silently, every LOG_ROLLOVER_RETRY_SECONDS. Within one process there
    is one handler per file (``build_file_handler``), so the process never
    blocks its own rotation. Production logs to stdout and has no file.
    """

    def __init__(self, log_path: Path) -> None:
        super().__init__(
            log_path,
            maxBytes=LOG_FILE_MAX_BYTES,
            backupCount=LOG_FILE_BACKUP_COUNT,
            encoding="utf-8",
        )
        self._retry_at = 0.0
        self._reported = False

    def shouldRollover(self, record: logging.LogRecord) -> int:
        """Not while a failed rotation is waiting out its retry interval."""
        if time.monotonic() < self._retry_at:
            return 0
        return super().shouldRollover(record)

    def doRollover(self) -> None:
        """Rotate; if the rename is refused, reopen the current file and say so once."""
        try:
            super().doRollover()
        except OSError as exc:
            self._retry_at = time.monotonic() + LOG_ROLLOVER_RETRY_SECONDS
            if self.stream is None:
                self.stream = self._open()
            if not self._reported:
                self._reported = True
                sys.stderr.write(
                    f"Could not rotate {self.baseFilename} ({exc}); another process "
                    f"holds it. Still writing to it, retrying every "
                    f"{LOG_ROLLOVER_RETRY_SECONDS}s without further notice\n"
                )


# One handler per file per process: a second handler on the same file holds it
# open, so every rotation by the first fails with WinError 32 on Windows.
_file_handlers: dict[Path, TolerantRotatingFileHandler] = {}


def build_file_handler(log_path: Path) -> RotatingFileHandler:
    """Return this process's rotating handler for ``log_path``, creating its folder."""
    key = log_path.resolve()
    handler = _file_handlers.get(key)
    if handler is None:
        key.parent.mkdir(parents=True, exist_ok=True)
        handler = TolerantRotatingFileHandler(key)
        _file_handlers[key] = handler
    return handler


def log_exception(logger: logging.Logger, message: str, **context: Any) -> None:
    """Log an exception with its full stack trace and structured context."""
    detail = " ".join(f"{key}={value}" for key, value in context.items())
    logger.error(f"{message} {detail}".strip(), exc_info=True)
