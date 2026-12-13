"""Per-target alert deliveries and enumeration CHECKs (FEAT-004, FEAT-005, DB-011)

Adds ``alert_deliveries``: one row per target of an alert, written before the
push so the ``alert_id`` can travel in it, and moved to RECEIVED when the
device acknowledges the push. Deleted with its alert and with its device. A
partial index over its PENDING rows serves the periodic sweep that fails the
ones a lost send left behind.
Alerts sent before this migration have no deliveries; their overall status
stands as it was.

Adds CHECK constraints so the columns the code branches on hold only the
values of their enumerations: ``devices.status`` and ``device_type``,
``devices.battery_level`` (0-100), ``alert_logs.status`` and
``discovered_devices.discovered_via``. The API has only ever written those
values; a status or battery level outside them is reset first, so the
constraint cannot refuse the upgrade on a stray row. A stray status becomes
UNKNOWN, which fails closed: it cannot be alerted until a heartbeat from the
device's own network proves where it is. ``device_type`` and
``discovered_via`` need no fix-up: every write has been validated against
DeviceType (since 0001) and DiscoverySource (since 0005, which created the
table), whose values have never changed. ``alert_logs.status`` has only ever
been written from AlertStatus.

The values are spelled out here, not read from the application's enums: this
file must keep describing the schema it created after those enums grow.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-13 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DEVICE_STATUSES = "'ONLINE', 'OFFLINE', 'UNKNOWN'"
DEVICE_TYPES = "'ios', 'android', 'windows', 'macos'"
ALERT_STATUSES = "'SENT', 'RECEIVED', 'FAILED'"
DELIVERY_STATUSES = "'PENDING', 'SENT', 'RECEIVED', 'FAILED', 'SUPPRESSED'"
DISCOVERY_SOURCES = "'MDNS', 'SWEEP'"
MIN_BATTERY_LEVEL = 0
MAX_BATTERY_LEVEL = 100

CHECKS: tuple[tuple[str, str, str], ...] = (
    ("ck_devices_status", "devices", f"status IN ({DEVICE_STATUSES})"),
    ("ck_devices_device_type", "devices", f"device_type IN ({DEVICE_TYPES})"),
    (
        "ck_devices_battery_level",
        "devices",
        f"battery_level BETWEEN {MIN_BATTERY_LEVEL} AND {MAX_BATTERY_LEVEL}",
    ),
    ("ck_alert_logs_status", "alert_logs", f"status IN ({ALERT_STATUSES})"),
    (
        "ck_discovered_devices_discovered_via",
        "discovered_devices",
        f"discovered_via IN ({DISCOVERY_SOURCES})",
    ),
)


def upgrade() -> None:
    """Apply this migration."""
    op.create_table(
        "alert_deliveries",
        sa.Column("alert_id", sa.UUID(), nullable=False),
        sa.Column("device_id", sa.UUID(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("error_code", sa.String(length=20), nullable=True),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(f"status IN ({DELIVERY_STATUSES})", name="ck_alert_deliveries_status"),
        sa.ForeignKeyConstraint(["alert_id"], ["alert_logs.alert_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["device_id"], ["devices.device_id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("alert_id", "device_id"),
    )
    op.create_index(
        op.f("ix_alert_deliveries_device_id"), "alert_deliveries", ["device_id"], unique=False
    )
    op.create_index(
        "ix_alert_deliveries_pending",
        "alert_deliveries",
        ["alert_id"],
        unique=False,
        postgresql_where=sa.text("status = 'PENDING'"),
    )

    op.execute(f"UPDATE devices SET status = 'UNKNOWN' WHERE status NOT IN ({DEVICE_STATUSES})")
    op.execute(
        "UPDATE devices SET battery_level = NULL "
        f"WHERE battery_level NOT BETWEEN {MIN_BATTERY_LEVEL} AND {MAX_BATTERY_LEVEL}"
    )
    for name, table, condition in CHECKS:
        op.create_check_constraint(name, table, condition)


def downgrade() -> None:
    """Revert this migration."""
    for name, table, _condition in reversed(CHECKS):
        op.drop_constraint(name, table, type_="check")
    op.drop_index("ix_alert_deliveries_pending", table_name="alert_deliveries")
    op.drop_index(op.f("ix_alert_deliveries_device_id"), table_name="alert_deliveries")
    op.drop_table("alert_deliveries")
