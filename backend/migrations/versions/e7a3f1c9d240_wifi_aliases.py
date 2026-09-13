"""further BSSIDs of one network

Revision ID: e7a3f1c9d240
Revises: d51a8c3e6b72
Create Date: 2026-09-13 23:40:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e7a3f1c9d240"
down_revision: str | None = "d51a8c3e6b72"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    op.create_table(
        "wifi_aliases",
        sa.Column("mac_address", sa.String(length=255), nullable=False),
        sa.Column("wifi_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["wifi_id"], ["wifi_networks.wifi_id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("mac_address"),
    )
    op.create_index(op.f("ix_wifi_aliases_wifi_id"), "wifi_aliases", ["wifi_id"], unique=False)


def downgrade() -> None:
    """Revert this migration."""
    op.drop_index(op.f("ix_wifi_aliases_wifi_id"), table_name="wifi_aliases")
    op.drop_table("wifi_aliases")
