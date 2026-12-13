"""Network display name (FEAT-009)

Adds ``wifi_networks.display_name``, the name the network's admin gives it
through ``PATCH /networks/current``. ``network_name`` stays the SSID the
phones report: BSSID adoption matches on it, so a rename must never touch it.
Null until the admin names the network.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-13 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# NETWORK_NAME_MAX_LENGTH in src/utils/constants.py at the time of writing.
DISPLAY_NAME_LENGTH = 64


def upgrade() -> None:
    """Apply this migration."""
    op.add_column(
        "wifi_networks",
        sa.Column("display_name", sa.String(length=DISPLAY_NAME_LENGTH), nullable=True),
    )


def downgrade() -> None:
    """Revert this migration."""
    op.drop_column("wifi_networks", "display_name")
