"""network trust model: per-admin BSSIDs, members and invites (decision D1)

A network is identified by its admin plus its BSSID, no longer by the BSSID
alone. Every BSSID of a network, its first included, moves into
``network_bssids`` keyed by ``(user_id, mac_address)``, so one admin cannot hold
a BSSID twice and two admins never collide. Joining someone else's network
needs an invite, recorded in ``network_invites`` and ``network_members``.

The downgrade restores the global unique index on ``wifi_networks.mac_address``.
It fails if two admins already hold networks on the same BSSID; delete one of
them first.

Revision ID: f3b8d2a61c47
Revises: e7a3f1c9d240
Create Date: 2026-12-05 12:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f3b8d2a61c47"
down_revision: str | None = "e7a3f1c9d240"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration."""
    _rekey_wifi_networks()
    _create_network_bssids()
    op.execute(
        "INSERT INTO network_bssids (user_id, mac_address, wifi_id) "
        "SELECT user_id, mac_address, wifi_id FROM wifi_networks"
    )
    op.execute(
        "INSERT INTO network_bssids (user_id, mac_address, wifi_id) "
        "SELECT n.user_id, a.mac_address, a.wifi_id FROM wifi_aliases a "
        "JOIN wifi_networks n ON n.wifi_id = a.wifi_id "
        "ON CONFLICT DO NOTHING"
    )
    op.drop_index(op.f("ix_wifi_aliases_wifi_id"), table_name="wifi_aliases")
    op.drop_table("wifi_aliases")
    _create_members_and_invites()


def _rekey_wifi_networks() -> None:
    """Swap the global BSSID uniqueness for per-admin uniqueness."""
    op.drop_index(op.f("ix_wifi_networks_mac_address"), table_name="wifi_networks")
    op.create_unique_constraint(
        "uq_wifi_networks_user_mac", "wifi_networks", ["user_id", "mac_address"]
    )
    op.create_unique_constraint("uq_wifi_networks_id_user", "wifi_networks", ["wifi_id", "user_id"])


def _create_network_bssids() -> None:
    """Every BSSID of every network, pinned to the network's admin."""
    op.create_table(
        "network_bssids",
        sa.Column("user_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column("mac_address", sa.String(length=255), nullable=False),
        sa.Column("wifi_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["wifi_id", "user_id"],
            ["wifi_networks.wifi_id", "wifi_networks.user_id"],
            name="fk_network_bssids_network",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", "mac_address"),
    )
    op.create_index(op.f("ix_network_bssids_wifi_id"), "network_bssids", ["wifi_id"], unique=False)


def _create_members_and_invites() -> None:
    """Accounts admitted by invite, and the invites themselves."""
    op.create_table(
        "network_members",
        sa.Column("wifi_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column("user_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.user_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["wifi_id"], ["wifi_networks.wifi_id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("wifi_id", "user_id"),
    )
    op.create_index(
        op.f("ix_network_members_user_id"), "network_members", ["user_id"], unique=False
    )
    op.create_table(
        "network_invites",
        sa.Column("invite_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column("wifi_id", sa.UUID(as_uuid=True), nullable=False),
        sa.Column("created_by", sa.UUID(as_uuid=True), nullable=False),
        sa.Column("code_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("redeemed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(["created_by"], ["users.user_id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["wifi_id"], ["wifi_networks.wifi_id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("invite_id"),
        sa.UniqueConstraint("code_hash"),
    )
    op.create_index(
        op.f("ix_network_invites_wifi_id"), "network_invites", ["wifi_id"], unique=False
    )


def downgrade() -> None:
    """Revert this migration."""
    op.drop_index(op.f("ix_network_invites_wifi_id"), table_name="network_invites")
    op.drop_table("network_invites")
    op.drop_index(op.f("ix_network_members_user_id"), table_name="network_members")
    op.drop_table("network_members")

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
    op.execute(
        "INSERT INTO wifi_aliases (mac_address, wifi_id) "
        "SELECT b.mac_address, b.wifi_id FROM network_bssids b "
        "JOIN wifi_networks n ON n.wifi_id = b.wifi_id "
        "WHERE b.mac_address <> n.mac_address "
        "ON CONFLICT DO NOTHING"
    )

    op.drop_index(op.f("ix_network_bssids_wifi_id"), table_name="network_bssids")
    op.drop_table("network_bssids")
    op.drop_constraint("uq_wifi_networks_id_user", "wifi_networks", type_="unique")
    op.drop_constraint("uq_wifi_networks_user_mac", "wifi_networks", type_="unique")
    op.create_index(
        op.f("ix_wifi_networks_mac_address"), "wifi_networks", ["mac_address"], unique=True
    )
