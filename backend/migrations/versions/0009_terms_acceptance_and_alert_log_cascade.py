"""Terms acceptance (D11) and cascading alert history (DB-009)

users.terms_version / terms_accepted_at record which Terms of Service and
Privacy Policy an account last accepted, and when; devices carry the same pair
for guests, who accept with no account to record it on. Existing rows start
null, so every existing user is prompted to accept on their next sign-in.

alert_logs referenced users and wifi_networks without ON DELETE, so deleting an
account or a network that had ever sent an alert failed on the foreign key.
Both now cascade, which lets account deletion be a single DELETE.

Revision ID: b3f1c8e2d9a4
Revises: a9e4c7d2f815
Create Date: 2026-12-05 21:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b3f1c8e2d9a4"
down_revision: str | None = "a9e4c7d2f815"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TERMS_VERSION_LENGTH = 32
TERMS_TABLES = ("users", "devices")

# PostgreSQL's names for the unnamed constraints of the initial schema.
SENDER_FK = "alert_logs_sender_user_id_fkey"
WIFI_FK = "alert_logs_wifi_id_fkey"


def _replace_alert_log_fks(ondelete: str | None) -> None:
    """Recreate both alert_logs foreign keys with the given ON DELETE action."""
    op.drop_constraint(SENDER_FK, "alert_logs", type_="foreignkey")
    op.drop_constraint(WIFI_FK, "alert_logs", type_="foreignkey")
    op.create_foreign_key(
        SENDER_FK, "alert_logs", "users", ["sender_user_id"], ["user_id"], ondelete=ondelete
    )
    op.create_foreign_key(
        WIFI_FK, "alert_logs", "wifi_networks", ["wifi_id"], ["wifi_id"], ondelete=ondelete
    )


def upgrade() -> None:
    """Apply this migration."""
    for table in TERMS_TABLES:
        op.add_column(
            table, sa.Column("terms_version", sa.String(length=TERMS_VERSION_LENGTH), nullable=True)
        )
        op.add_column(
            table, sa.Column("terms_accepted_at", sa.DateTime(timezone=True), nullable=True)
        )
    _replace_alert_log_fks("CASCADE")


def downgrade() -> None:
    """Revert this migration."""
    _replace_alert_log_fks(None)
    for table in TERMS_TABLES:
        op.drop_column(table, "terms_accepted_at")
        op.drop_column(table, "terms_version")
