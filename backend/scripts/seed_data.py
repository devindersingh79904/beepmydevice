"""Populate a local database with one admin account for manual testing.

Creates one user, the WiFi network they administer and one device of every
supported type, through the same services the API uses, so every invariant the
API keeps holds here too. The password is generated with ``secrets`` unless
``--password`` names one that meets the server's own rules, and is written to
stdout once, never to the logger, so it never lands in a log file.

Refuses to run unless ENVIRONMENT is development or test, before it opens a
connection, and refuses an email that already has an account. Never called
from docker/entrypoint.sh.

Usage:
    python -m scripts.seed_data [--email admin@example.com] [--password ...]
"""

import argparse
import secrets
import sys
import uuid
from collections.abc import Sequence
from dataclasses import dataclass

from pydantic import ValidationError
from sqlalchemy.orm import Session

from scripts.init_db import refuse_outside_development
from src.database import session_scope
from src.schemas.device import DeviceRegisterRequest
from src.schemas.user import UserRegisterRequest
from src.services.auth_service import EmailTakenError
from src.services.device_details import DeviceDetails
from src.services.factories import auth_service, device_registrar
from src.utils.constants import TERMS_VERSION, DeviceType
from src.utils.logger import get_logger

logger = get_logger("seed_data")

# A reserved example domain: email validation refuses special-use ones such as .local.
DEFAULT_EMAIL = "admin@example.com"
# 18 random bytes: 24 URL-safe characters, well inside the password bounds.
GENERATED_PASSWORD_BYTES = 18
# Locally administered (second bit of the first octet), so it is no real router's.
SEED_BSSID = "DA:7A:5E:ED:00:01"
SEED_NETWORK_NAME = "Seeded-Home-WiFi"
SAMPLE_DEVICES: tuple[tuple[str, DeviceType, str], ...] = (
    ("Seeded iPhone", DeviceType.IOS, "17.5"),
    ("Seeded Pixel", DeviceType.ANDROID, "14"),
    ("Seeded Windows laptop", DeviceType.WINDOWS, "11"),
    ("Seeded MacBook", DeviceType.MACOS, "14.5"),
)


@dataclass(frozen=True)
class SeedResult:
    """What one seeding run created."""

    user_id: uuid.UUID
    device_ids: tuple[uuid.UUID, ...]


def generate_password() -> str:
    """A fresh random password; never a fixed one."""
    return secrets.token_urlsafe(GENERATED_PASSWORD_BYTES)


def seed(db: Session, account: UserRegisterRequest) -> SeedResult:
    """Create the admin, their network and the sample devices in ``db``.

    Raises:
        EmailTakenError: If the email already has an account.
    """
    user_id = auth_service(db).register(account.email, account.password, TERMS_VERSION)
    devices = device_registrar(db)
    device_ids = tuple(
        devices.register_device(user_id, _device_info(name, kind, version)).device.device_id
        for name, kind, version in SAMPLE_DEVICES
    )
    return SeedResult(user_id, device_ids)


def _device_info(name: str, kind: DeviceType, version: str) -> DeviceDetails:
    """A registration body, validated by the API's own schema; no push token."""
    request = DeviceRegisterRequest(
        device_name=name,
        device_type=kind,
        device_os_version=version,
        wifi_mac=SEED_BSSID,
        network_name=SEED_NETWORK_NAME,
        install_id=f"seed-{kind.value}",
    )
    return DeviceDetails(**request.model_dump(mode="json"))


def _parse(argv: Sequence[str] | None) -> argparse.Namespace:
    """Read --email and --password."""
    parser = argparse.ArgumentParser(description="Seed one admin account for local testing.")
    parser.add_argument("--email", default=DEFAULT_EMAIL)
    parser.add_argument("--password", help="defaults to a random one; must meet the rules")
    return parser.parse_args(argv)


def _account(email: str, password: str) -> UserRegisterRequest | None:
    """The account as /auth/register would accept it, or None after writing why not."""
    try:
        return UserRegisterRequest(email=email, password=password, terms_version=TERMS_VERSION)
    except ValidationError as exc:
        # Field names and messages only: the input would echo the password.
        for error in exc.errors(include_input=False):
            field = ".".join(str(part) for part in error["loc"])
            sys.stderr.write(f"seed_data: {field} {error['msg']}\n")
        return None


def main(argv: Sequence[str] | None = None) -> int:
    """Seed the database; returns the exit status."""
    if refuse_outside_development("seed_data"):
        return 1
    args = _parse(argv)
    account = _account(args.email, args.password or generate_password())
    if account is None:
        return 1
    try:
        with session_scope(expected=(EmailTakenError,)) as db:
            result = seed(db, account)
    except EmailTakenError:
        sys.stderr.write(f"seed_data: {account.email} already has an account; nothing changed\n")
        return 1
    logger.info(f"Seeded user {result.user_id} with {len(result.device_ids)} devices")
    shown = "(the one given with --password)" if args.password else account.password
    sys.stdout.write(f"Email: {account.email}\nPassword: {shown}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
