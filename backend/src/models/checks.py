"""CHECK constraints that pin a column to an enumeration (DB-011).

Pydantic guards these values at the API, but the code branches on them (an
``UNKNOWN`` status is the alert gate), so the database refuses anything else
too. A migration adding one of these spells the values out literally, since it
must keep describing the schema it created after the enum grows.
"""

from enum import Enum

from sqlalchemy import CheckConstraint


def one_of(column: str, values: type[Enum], name: str) -> CheckConstraint:
    """A CHECK that ``column`` holds one of ``values``' members' values."""
    allowed = ", ".join(f"'{member.value}'" for member in values)
    return CheckConstraint(f"{column} IN ({allowed})", name=name)
