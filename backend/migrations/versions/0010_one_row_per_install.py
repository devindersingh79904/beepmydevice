"""One device row per install, one network per router, case-blind emails (B2)

Nothing in the schema stopped one phone from having many ``devices`` rows
(DB-001, DB-002, DB-003). This migration cleans up what that left behind and
then makes the database refuse it:

1. Empty ``push_token`` and ``install_id`` values become NULL.
2. Stray automatic networks of one admin that share an SSID with an older
   network of theirs are merged into it (BE-007, DB-006): devices, discovered
   devices, alert history, BSSIDs, members and invites move to the oldest one.
3. Duplicate devices are removed, first per ``install_id`` and then per
   ``push_token``. The row kept is the one that heartbeat most recently (then
   the newest). Alert history that named a removed row is re-pointed at the
   row kept; ``target_devices`` holds IDs as text, with no foreign key.
4. Partial unique indexes on ``install_id`` and ``push_token`` (NULLs allowed),
   ``devices.last_bssid``, and a unique index on ``lower(email)`` (DB-012).

Downgrade drops the indexes and the column. Rows deleted or merged by the
upgrade are not restored.

Revision ID: c8d4b2e6f917
Revises: b3f1c8e2d9a4
Create Date: 2026-12-05 23:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8d4b2e6f917"
down_revision: str | None = "b3f1c8e2d9a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAC_LENGTH = 255
IDENTITY_COLUMNS = ("install_id", "push_token")

# Tables that hang off wifi_networks by wifi_id and have no uniqueness that a
# merge could break.
PLAIN_NETWORK_CHILDREN = ("devices", "alert_logs", "network_bssids", "network_invites")
# Tables whose rows are unique per network on another column: a stray's row
# that the keeper already has is dropped before the rest move.
KEYED_NETWORK_CHILDREN = (("discovered_devices", "ip_address"), ("network_members", "user_id"))


def _blank_identities_to_null() -> None:
    """DB-003: '' was stored when push permission was denied."""
    for column in IDENTITY_COLUMNS:
        op.execute(f"UPDATE devices SET {column} = NULL WHERE btrim({column}) = ''")


def _merge_stray_networks() -> None:
    """Fold each admin's automatic networks into their oldest network with the same SSID."""
    op.execute(
        """
        CREATE TEMP TABLE network_merge ON COMMIT DROP AS
        SELECT stray, keeper FROM (
            SELECT wifi_id AS stray, auto_created,
                   first_value(wifi_id) OVER (
                       PARTITION BY user_id, network_name ORDER BY created_at, wifi_id
                   ) AS keeper
            FROM wifi_networks WHERE network_name IS NOT NULL
        ) ranked
        WHERE stray <> keeper AND auto_created
        """
    )
    for table, key in KEYED_NETWORK_CHILDREN:
        op.execute(
            f"""
            DELETE FROM {table} s USING network_merge m, {table} k
            WHERE s.wifi_id = m.stray AND k.wifi_id = m.keeper AND k.{key} = s.{key}
            """
        )
    for table in (*PLAIN_NETWORK_CHILDREN, *(table for table, _ in KEYED_NETWORK_CHILDREN)):
        op.execute(
            f"UPDATE {table} t SET wifi_id = m.keeper FROM network_merge m WHERE t.wifi_id = m.stray"
        )
    op.execute("DELETE FROM wifi_networks w USING network_merge m WHERE w.wifi_id = m.stray")


def _dedupe_devices(column: str) -> None:
    """Keep one row per value of ``column``: the latest to heartbeat, then the newest."""
    op.execute(
        f"""
        CREATE TEMP TABLE device_merge ON COMMIT DROP AS
        SELECT loser, keeper FROM (
            SELECT device_id AS loser,
                   first_value(device_id) OVER (
                       PARTITION BY {column}
                       ORDER BY last_heartbeat DESC NULLS LAST, created_at DESC, device_id DESC
                   ) AS keeper
            FROM devices WHERE {column} IS NOT NULL
        ) ranked
        WHERE loser <> keeper
        """
    )
    op.execute(
        """
        UPDATE alert_logs a SET target_devices = ARRAY(
            SELECT DISTINCT coalesce(m.keeper::text, t.id)
            FROM unnest(a.target_devices) AS t(id)
            LEFT JOIN device_merge m ON m.loser::text = t.id
        )
        WHERE EXISTS (SELECT 1 FROM device_merge m WHERE m.loser::text = ANY (a.target_devices))
        """
    )
    op.execute("DELETE FROM devices d USING device_merge m WHERE d.device_id = m.loser")
    op.execute("DROP TABLE device_merge")


def upgrade() -> None:
    """Apply this migration."""
    _blank_identities_to_null()
    _merge_stray_networks()
    for column in IDENTITY_COLUMNS:
        _dedupe_devices(column)

    op.drop_index("ix_devices_install_id", table_name="devices")
    for column in IDENTITY_COLUMNS:
        op.create_index(
            f"uq_devices_{column}",
            "devices",
            [column],
            unique=True,
            postgresql_where=sa.text(f"{column} IS NOT NULL"),
        )
    op.add_column("devices", sa.Column("last_bssid", sa.String(length=MAC_LENGTH), nullable=True))
    op.create_index("uq_users_email_lower", "users", [sa.text("lower(email)")], unique=True)


def downgrade() -> None:
    """Revert this migration; deleted duplicates and merged networks stay gone."""
    op.drop_index("uq_users_email_lower", table_name="users")
    op.drop_column("devices", "last_bssid")
    for column in IDENTITY_COLUMNS:
        op.drop_index(f"uq_devices_{column}", table_name="devices")
    op.create_index("ix_devices_install_id", "devices", ["install_id"], unique=False)
