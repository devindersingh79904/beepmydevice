"""wifi_networks.auto_created: tell automatic networks from chosen ones (decision D10)

A network is created automatically only on a user's first registration, when
they neither administer nor belong to any network. Redeeming an invite later
removes such a network if nobody else is left in it. A network the user made on
purpose ("Use this WiFi as my network") must survive that, so the two are told
apart by this column.

Every existing network was made by registration, so they all start as
automatic.

Revision ID: a9e4c7d2f815
Revises: f3b8d2a61c47
Create Date: 2026-12-05 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a9e4c7d2f815"
down_revision: str | None = "f3b8d2a61c47"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    op.add_column(
        "wifi_networks",
        sa.Column(
            "auto_created",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("true"),
        ),
    )


def downgrade() -> None:
    """Revert this migration."""
    op.drop_column("wifi_networks", "auto_created")
