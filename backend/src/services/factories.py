"""Wiring: each service built with its collaborators, for one request's session (QUAL-009).

Services take their collaborators as constructor arguments and never build
them (backend/docs/CODING_STYLE.md section 3). These factories are the one
place that does, so routes, scripts and tests ask for a ready service by name
and a test can still build one by hand with a stand-in collaborator.
"""

from sqlalchemy.orm import Session

from src.services.alert_dispatch import AlertDispatcher
from src.services.alert_ledger import DeliveryLedger
from src.services.alert_service import AlertService
from src.services.auth_service import AuthService
from src.services.device_identity import DeviceIdentity
from src.services.device_registration import DeviceRegistrar
from src.services.device_service import DeviceService
from src.services.invite_service import InviteService
from src.services.membership_service import MembershipService
from src.services.network_service import NetworkService
from src.services.notification_service import NotificationService
from src.services.password_service import PasswordService
from src.services.session_service import SessionService


def auth_service(db: Session) -> AuthService:
    """Accounts, sign-in and sign-out, terms and preferences."""
    return AuthService(db, SessionService(db))


def password_service(db: Session) -> PasswordService:
    """Password changes and resets."""
    return PasswordService(db, SessionService(db))


def invite_service(db: Session) -> InviteService:
    """Invites, and joining a network with one."""
    return InviteService(db, MembershipService(db))


def device_service(db: Session) -> DeviceService:
    """The device registry."""
    return DeviceService(db, MembershipService(db))


def device_registrar(db: Session) -> DeviceRegistrar:
    """Device registration."""
    return DeviceRegistrar(db, NetworkService(db), DeviceIdentity(db), invite_service(db))


def alert_dispatcher(db: Session) -> AlertDispatcher:
    """One alert send; the pushing notifier holds no session (R-005)."""
    return AlertDispatcher(
        alert_service(db), NotificationService(), NotificationService(db), db.commit
    )


def alert_service(db: Session) -> AlertService:
    """Alert authorisation and records."""
    return AlertService(db, DeliveryLedger(db))
