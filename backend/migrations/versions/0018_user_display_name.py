"""Add optional display_name to users (FEAT-008, BMD-4).

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-14 11:45:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    op.add_column("users", sa.Column("display_name", sa.String(length=80), nullable=True))


def downgrade() -> None:
    """Revert this migration."""
    op.drop_column("users", "display_name")
