"""Shared contracts used across every endpoint."""

from typing import Any, Generic, TypeVar

from pydantic import BaseModel, Field

from src.utils.constants import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MIN_PAGE_NUMBER

T = TypeVar("T")


class PaginationParams(BaseModel):
    """Query parameters for every list endpoint; prefix sort with '-' for descending."""

    page: int = Field(default=MIN_PAGE_NUMBER, ge=MIN_PAGE_NUMBER)
    limit: int = Field(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE)
    sort: str | None = None


class PaginationMeta(BaseModel):
    """The pagination block returned under data.pagination."""

    current_page: int
    total_pages: int
    total_count: int
    page_size: int
    has_next: bool
    has_prev: bool


class ErrorDetail(BaseModel):
    """One entry in the errors array."""

    code: str
    message: str
    field: str | None = None


class ResponseEnvelope(BaseModel, Generic[T]):
    """The response shape, for OpenAPI only; responses are built by src.utils.responses."""

    success: bool
    status_code: int
    data: dict[str, Any] | None
    errors: list[ErrorDetail] = Field(default_factory=list)
    correlation_id: str
    timestamp: str
    message: str | None = None
