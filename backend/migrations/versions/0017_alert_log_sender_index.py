"""Alert history by sender, newest first (DB-010)

``GET /alerts/logs`` filters on ``sender_user_id`` and orders by
``created_at DESC``; the two had separate indexes, so PostgreSQL read every one
of the sender's alerts and sorted them. One composite index serves the page
directly, and serves the sender foreign key's cascade too, so the single-column
``ix_alert_logs_sender_user_id`` it supersedes is dropped.

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-13 18:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    op.create_index(
        "ix_alert_logs_sender_created",
        "alert_logs",
        ["sender_user_id", sa.text("created_at DESC")],
        unique=False,
    )
    op.drop_index(op.f("ix_alert_logs_sender_user_id"), table_name="alert_logs")


def downgrade() -> None:
    """Revert this migration."""
    op.create_index(
        op.f("ix_alert_logs_sender_user_id"), "alert_logs", ["sender_user_id"], unique=False
    )
    op.drop_index("ix_alert_logs_sender_created", table_name="alert_logs")
