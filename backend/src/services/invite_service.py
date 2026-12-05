"""Invites: the only way into a network you do not administer.

A code is short-lived, single-use and stored only as a keyed hash. Redeeming it
is a single conditional UPDATE, so two phones racing for one code cannot both
get in.
"""

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from src.config import settings
from src.models.network_invite import NetworkInvite
from src.models.wifi_network import WiFiNetwork
from src.services.membership_service import MembershipService
from src.services.network_service import current_network_id
from src.utils.constants import (
    INVITE_CODE_ALPHABET,
    INVITE_CODE_GROUP_SIZE,
    INVITE_CODE_LENGTH,
    INVITE_CODE_SEPARATOR,
    INVITE_EXPIRE_MINUTES,
    MAX_ACTIVE_INVITES_PER_NETWORK,
)
from src.utils.logger import get_logger

logger = get_logger("invite_service")


class InvalidInviteError(PermissionError):
    """The code is unknown, expired, revoked or already used (INVITE_001).

    One error for all four, so a caller cannot learn which codes exist.
    """


class InviteRequiredError(PermissionError):
    """Joining this network needs an invite and none was given (INVITE_002)."""


class NoNetworkToInviteError(LookupError):
    """The caller administers no network to invite anyone into (INVITE_003)."""


class TooManyInvitesError(ValueError):
    """The network already has the maximum number of open invites (INVITE_004)."""


class InviteNotFoundError(LookupError):
    """No open invite with that ID on a network the caller administers (INVITE_005)."""


def normalize_invite_code(code: str) -> str:
    """Uppercase and strip separators and spaces, so a typed code matches."""
    return "".join(char for char in code.upper() if char.isalnum())


def format_invite_code(raw: str) -> str:
    """Group a raw code for display, e.g. ``ABCDE-FGHJK``."""
    groups = [
        raw[i : i + INVITE_CODE_GROUP_SIZE] for i in range(0, len(raw), INVITE_CODE_GROUP_SIZE)
    ]
    return INVITE_CODE_SEPARATOR.join(groups)


def hash_invite_code(code: str) -> str:
    """Keyed hash of a normalised code; the key keeps a leaked table unguessable offline."""
    return hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        normalize_invite_code(code).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _open_invite() -> ColumnElement[bool]:
    """SQL condition for an invite that can still be redeemed."""
    return (
        NetworkInvite.redeemed_at.is_(None)
        & NetworkInvite.revoked_at.is_(None)
        & (NetworkInvite.expires_at > func.now())
    )


class InviteService:
    """Issues, lists, revokes and redeems network invites."""

    def __init__(self, db: Session, members: MembershipService) -> None:
        """Store the injected session and the membership service."""
        self._db = db
        self._members = members

    def create_invite(self, admin_user_id: uuid.UUID) -> tuple[NetworkInvite, str, WiFiNetwork]:
        """Issue a code for the caller's current network.

        Returns:
            The invite row, the code in display form (shown once, never stored),
            and the network it admits to.

        Raises:
            NoNetworkToInviteError: If the caller administers no network.
            TooManyInvitesError: If MAX_ACTIVE_INVITES_PER_NETWORK are open.
        """
        network = self._current_network(admin_user_id)
        if len(self._open_invites(network.wifi_id)) >= MAX_ACTIVE_INVITES_PER_NETWORK:
            raise TooManyInvitesError("This network has too many open invites")

        raw = "".join(secrets.choice(INVITE_CODE_ALPHABET) for _ in range(INVITE_CODE_LENGTH))
        invite = NetworkInvite(
            wifi_id=network.wifi_id,
            created_by=admin_user_id,
            code_hash=hash_invite_code(raw),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=INVITE_EXPIRE_MINUTES),
        )
        self._db.add(invite)
        self._db.flush()
        logger.info(f"Invite {invite.invite_id} issued for network {network.wifi_id}")
        return invite, format_invite_code(raw), network

    def list_invites(self, admin_user_id: uuid.UUID) -> list[NetworkInvite]:
        """Return the open invites on the caller's current network, newest first.

        Raises:
            NoNetworkToInviteError: If the caller administers no network.
        """
        return self._open_invites(self._current_network(admin_user_id).wifi_id)

    def revoke_invite(self, admin_user_id: uuid.UUID, invite_id: uuid.UUID) -> None:
        """Make an open invite unusable.

        Raises:
            InviteNotFoundError: If no open invite with that ID is on a network
                the caller administers; not-found and not-yours look the same.
        """
        invite = self._db.execute(
            select(NetworkInvite)
            .join(WiFiNetwork, WiFiNetwork.wifi_id == NetworkInvite.wifi_id)
            .where(NetworkInvite.invite_id == invite_id, WiFiNetwork.user_id == admin_user_id)
            .where(_open_invite())
        ).scalar_one_or_none()
        if invite is None:
            raise InviteNotFoundError(f"No open invite {invite_id}")
        invite.revoked_at = datetime.now(timezone.utc)
        self._db.flush()
        logger.info(f"Invite {invite_id} revoked")

    def redeem(self, code: str) -> WiFiNetwork:
        """Consume a code and return the network it admits to.

        Raises:
            InvalidInviteError: If the code is unknown, expired, revoked or used.
        """
        self._db.flush()
        wifi_id = self._db.execute(
            update(NetworkInvite)
            .where(NetworkInvite.code_hash == hash_invite_code(code), _open_invite())
            .values(redeemed_at=func.now())
            .returning(NetworkInvite.wifi_id)
        ).scalar_one_or_none()
        network = self._db.get(WiFiNetwork, wifi_id) if wifi_id is not None else None
        if network is None:
            logger.warning("Rejected an invalid, expired or used invite code")
            raise InvalidInviteError("This invite code is not valid")
        logger.info(f"Invite redeemed for network {network.wifi_id}")
        return network

    def join_as_user(self, user_id: uuid.UUID, code: str) -> WiFiNetwork:
        """Redeem a code as a signed-in user, who becomes a member of its network.

        Their phones move in with them; see ``MembershipService.join``.

        Raises:
            InvalidInviteError: If the code cannot be redeemed.
        """
        network = self.redeem(code)
        self._members.join(user_id, network)
        return network

    def _current_network(self, admin_user_id: uuid.UUID) -> WiFiNetwork:
        """The network the caller administers in the dashboard."""
        wifi_id = current_network_id(self._db, admin_user_id)
        network = self._db.get(WiFiNetwork, wifi_id) if wifi_id is not None else None
        if network is None:
            raise NoNetworkToInviteError("You do not administer a WiFi network")
        return network

    def _open_invites(self, wifi_id: uuid.UUID) -> list[NetworkInvite]:
        """Every redeemable invite on one network, newest first."""
        return list(
            self._db.execute(
                select(NetworkInvite)
                .where(NetworkInvite.wifi_id == wifi_id, _open_invite())
                .order_by(NetworkInvite.created_at.desc(), NetworkInvite.invite_id)
            ).scalars()
        )
