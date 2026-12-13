"""devices.device_name NOT NULL (DB-014)

``POST /devices/register`` has always required ``device_name``, but the column
allowed NULL. Rows written before the request required it are named
``Unknown device`` (GUEST_DEVICE_NAME_FALLBACK), then the column becomes
NOT NULL, so the column, the request and the response agree.

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-13 18:20:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# GUEST_DEVICE_NAME_FALLBACK in src/utils/constants.py at the time of writing.
FALLBACK_NAME = "Unknown device"
DEVICE_NAME_LENGTH = 255


def upgrade() -> None:
    """Apply this migration."""
    op.execute(
        sa.text("UPDATE devices SET device_name = :name WHERE device_name IS NULL").bindparams(
            name=FALLBACK_NAME
        )
    )
    op.alter_column(
        "devices",
        "device_name",
        existing_type=sa.String(length=DEVICE_NAME_LENGTH),
        nullable=False,
    )


def downgrade() -> None:
    """Revert this migration; the backfilled names stay."""
    op.alter_column(
        "devices",
        "device_name",
        existing_type=sa.String(length=DEVICE_NAME_LENGTH),
        nullable=True,
    )
