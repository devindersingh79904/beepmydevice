"""Refresh reuse grace window (FEAT-003)

Adds ``auth_sessions.previous_token_hash`` and ``auth_sessions.rotated_at``.
A refresh token presented again within ``REFRESH_REUSE_GRACE_SECONDS`` of its
rotation (the client lost the response) is answered with the pair that
rotation issued, instead of ending the session; any other reuse still ends it.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-13 18:10:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# TOKEN_HASH_LENGTH (SHA-256 hex) in src/utils/constants.py.
TOKEN_HASH_LENGTH = 64


def upgrade() -> None:
    """Apply this migration."""
    op.add_column(
        "auth_sessions",
        sa.Column("previous_token_hash", sa.String(length=TOKEN_HASH_LENGTH), nullable=True),
    )
    op.add_column(
        "auth_sessions",
        sa.Column("rotated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Revert this migration."""
    op.drop_column("auth_sessions", "rotated_at")
    op.drop_column("auth_sessions", "previous_token_hash")
