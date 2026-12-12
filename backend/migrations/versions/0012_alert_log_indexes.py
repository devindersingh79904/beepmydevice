"""Alert history indexes (R-011)

Adds a GIN index on ``alert_logs.target_devices``, which serves the ``@>``
filter of ``GET /alerts/logs/device/{id}``, and a btree index on
``alert_logs.wifi_id``, which that filter pairs with it and which the
network-delete cascade scans. Rows past ``ALERT_LOG_RETENTION_DAYS`` are
pruned by the API's periodic pass, not by this migration.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-13 12:00:00.000000
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    op.create_index(
        "ix_alert_logs_target_devices",
        "alert_logs",
        ["target_devices"],
        unique=False,
        postgresql_using="gin",
    )
    op.create_index(op.f("ix_alert_logs_wifi_id"), "alert_logs", ["wifi_id"], unique=False)


def downgrade() -> None:
    """Revert this migration."""
    op.drop_index(op.f("ix_alert_logs_wifi_id"), table_name="alert_logs")
    op.drop_index("ix_alert_logs_target_devices", table_name="alert_logs")
