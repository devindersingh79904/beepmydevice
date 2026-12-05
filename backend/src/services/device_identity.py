"""Which row a registering phone already has, and which rows it supersedes (B2).

One install is one row. ``devices.install_id`` and ``devices.push_token`` are
each unique (partial indexes, nulls allowed), so the database itself refuses a
second row for one phone; this module keeps registration from ever asking for
one. Registrations of one install are serialised on a transaction advisory
lock, so two at once (a retry after a timeout, a token rotation mid-request)
read the same row instead of both inserting.

A row changes hands only by being replaced: when the caller is not the party
that row belongs to (another account, a guest without that row's device token,
an account taking over a guest row), the old row is deleted and a fresh one,
with a fresh ``device_id``, is written. Old device tokens and alert history
therefore never carry over to a new party, and an install id, which is only a
client claim, can never be used to capture someone else's row.
"""

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from src.models.device import Device
from src.utils.constants import (
    DEVICE_LOCK_HASH_SEED,
    DEVICE_LOCK_INSTALL_PREFIX,
    DEVICE_LOCK_PUSH_PREFIX,
    DEVICE_RETIRE_AFTER_DAYS,
)
from src.utils.logger import get_logger
from src.utils.validators import blank_to_none

logger = get_logger("device_identity")


class DeviceIdentity:
    """Resolves and retires device rows by install id, push token and device token."""

    def __init__(self, db: Session) -> None:
        """Store the injected request-scoped session."""
        self._db = db

    def lock(self, device_info: dict[str, Any]) -> None:
        """Serialise registrations of this install and push token until commit.

        Keys are taken in sorted order, so two requests sharing one key cannot
        deadlock on the other.
        """
        keys = sorted(
            prefix + value
            for prefix, value in (
                (DEVICE_LOCK_INSTALL_PREFIX, blank_to_none(device_info.get("install_id"))),
                (DEVICE_LOCK_PUSH_PREFIX, blank_to_none(device_info.get("push_token"))),
            )
            if value is not None
        )
        for key in keys:
            self._db.execute(
                select(
                    func.pg_advisory_xact_lock(func.hashtextextended(key, DEVICE_LOCK_HASH_SEED))
                )
            )

    def find(
        self,
        user_id: uuid.UUID | None,
        device_info: dict[str, Any],
        guest_device_id: uuid.UUID | None,
    ) -> Device | None:
        """Return the row this phone already has, whoever it belongs to.

        A guest's own device token comes first: it is proof, not a claim. Then
        the install id, then the push token (a client too old to send an install
        id, or a row written before it sent one).
        A device token for a row that is no longer a guest's finds nothing, so
        a stale guest token cannot pull an owned row back.
        """
        if user_id is None and guest_device_id is not None:
            row = self._db.get(Device, guest_device_id)
            if row is not None and row.is_guest:
                return row
        install_id = blank_to_none(device_info.get("install_id"))
        if install_id is not None:
            row = self._one(Device.install_id == install_id)
            if row is not None:
                return row
        push_token = blank_to_none(device_info.get("push_token"))
        return self._one(Device.push_token == push_token) if push_token else None

    @staticmethod
    def continues(
        row: Device | None, user_id: uuid.UUID | None, guest_device_id: uuid.UUID | None
    ) -> bool:
        """True when the caller is the party this row belongs to, so it is kept as is.

        That is the same account, or a guest presenting this row's device token.
        """
        if row is None:
            return False
        if user_id is not None:
            return row.user_id == user_id
        return row.is_guest and row.device_id == guest_device_id

    def retire(
        self,
        keep: Device | None,
        found: Device | None,
        device_info: dict[str, Any],
    ) -> set[uuid.UUID]:
        """Delete every other row of this phone before ``keep`` is written.

        That is the row found for it when it is being replaced, and any row
        holding its install id or push token. Flushed here, ahead of the write,
        so the unique indexes never see two rows at once.

        Returns:
            The networks the deleted rows were on, whose dashboards must hear of it.
        """
        conditions = self._identity_conditions(found, device_info)
        if not conditions:
            return set()
        query = select(Device).where(or_(*conditions))
        if keep is not None:
            query = query.where(Device.device_id != keep.device_id)
        return self._delete_all(query, "superseded by a newer registration")

    def retire_lookalikes(self, device: Device) -> set[uuid.UUID]:
        """Delete this account's long-dead rows for the same phone under an older install id.

        An install id changes on an iOS reinstall, an Android factory reset or a
        build signed with another key. The old row is recognised by the same
        owner, name and platform, and by being provably dead: no heartbeat for
        ``DEVICE_RETIRE_AFTER_DAYS``. Never by short-term liveness (BE-026): two
        family phones of one model share a name, and one that is merely asleep
        must stay listed and alertable. Called only when an install registers
        for the first time.

        Returns:
            The networks the deleted rows were on.
        """
        if device.user_id is None or device.device_name is None:
            return set()
        cutoff = datetime.now(timezone.utc) - timedelta(days=DEVICE_RETIRE_AFTER_DAYS)
        query = select(Device).where(
            Device.user_id == device.user_id,
            Device.device_name == device.device_name,
            Device.device_type == device.device_type,
            Device.device_id != device.device_id,
            or_(Device.last_heartbeat.is_(None), Device.last_heartbeat < cutoff),
        )
        return self._delete_all(query, "replaced by a new install of the same phone")

    @staticmethod
    def _identity_conditions(
        found: Device | None, device_info: dict[str, Any]
    ) -> list[ColumnElement[bool]]:
        """SQL conditions matching any row that is this phone."""
        conditions: list[ColumnElement[bool]] = []
        if found is not None:
            conditions.append(Device.device_id == found.device_id)
        install_id = blank_to_none(device_info.get("install_id"))
        if install_id is not None:
            conditions.append(Device.install_id == install_id)
        push_token = blank_to_none(device_info.get("push_token"))
        if push_token is not None:
            conditions.append(Device.push_token == push_token)
        return conditions

    def _one(self, condition: ColumnElement[bool]) -> Device | None:
        """The row matching a unique identity, if any."""
        return self._db.execute(select(Device).where(condition)).scalar_one_or_none()

    def _delete_all(self, query: Select[tuple[Device]], reason: str) -> set[uuid.UUID]:
        """Delete every row the query returns, flush, and return the networks they were on."""
        rows = list(self._db.execute(query).scalars())
        for row in rows:
            logger.info(f"Device {row.device_id} deleted: {reason}")
            self._db.delete(row)
        self._db.flush()
        return {row.wifi_id for row in rows}
