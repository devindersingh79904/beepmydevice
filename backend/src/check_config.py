"""Validate the configuration once, without touching the database.

``python -m src.check_config`` exits 0 when the settings load, and 1 with one
line per problem when they do not. The container entrypoint runs it before
migrations and before Uvicorn, so a bad setting fails once and clearly instead
of as ten identical migration tracebacks (DEP-020).

Only pydantic's message is printed, never the input it rejected: the input is
the whole settings dict, DATABASE_URL and SECRET_KEY included.
"""

import sys

from pydantic import ValidationError


def describe(error: ValidationError) -> list[str]:
    """One line per validation error: the field (if any) and the message, no input."""
    lines = []
    for detail in error.errors(include_input=False, include_url=False):
        field = ".".join(str(part) for part in detail["loc"])
        lines.append(f"{field}: {detail['msg']}" if field else detail["msg"])
    return lines


def main() -> int:
    """Load the settings; print what is wrong and return 1 if they do not load."""
    try:
        # Imported here: src.config builds the settings at import time, which
        # is exactly the step that raises.
        from src.config import get_settings  # pylint: disable=import-outside-toplevel

        get_settings()
    except ValidationError as error:
        print("\n".join(describe(error)), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
