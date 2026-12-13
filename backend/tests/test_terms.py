"""Terms of Service / Privacy Policy acceptance (D11): accounts, guests, and the version guard."""

import json
import logging
import uuid
from collections.abc import Generator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.models.device import Device
from src.models.network_invite import NetworkInvite
from src.models.user import User
from src.services.auth_service import TermsNotAcceptedError
from src.services.device_details import DeviceDetails
from src.services.factories import device_registrar
from src.utils.constants import ALERT_LOG_RETENTION_DAYS, TERMS_VERSION, ErrorCode
from tests.conftest import (
    VALID_MAC,
    create_invite,
    device_payload,
    register_device,
    register_user,
)

PASSWORD = "CorrectHorse9"
STALE_VERSION = "2000-01-01"
LEGAL_DOCUMENTS = Path(__file__).resolve().parents[2] / "web" / "legal" / "documents.json"


def _errors(response: object) -> list[dict[str, str]]:
    """Return the errors array of a response body."""
    return response.json()["errors"]  # type: ignore[attr-defined, no-any-return]


def _assert_terms_refused(response: object) -> None:
    """The one answer for missing and stale terms alike: 422 VAL_005 on terms_version."""
    assert response.status_code == 422  # type: ignore[attr-defined]
    assert [(e["code"], e["field"]) for e in _errors(response)] == [
        (ErrorCode.TERMS_NOT_ACCEPTED.value, "terms_version")
    ]


def _user(db: Session, email: str) -> User | None:
    """The account registered with this address, if any."""
    return db.execute(select(User).where(User.email == email)).scalar_one_or_none()


def _device_count(db: Session) -> int:
    """How many device rows exist."""
    return int(db.execute(select(func.count()).select_from(Device)).scalar_one())


def test_terms_version_matches_the_published_legal_documents() -> None:
    """The backend must demand the version the web publishes, or nobody can register."""
    published = json.loads(LEGAL_DOCUMENTS.read_text(encoding="utf-8"))["version"]

    assert TERMS_VERSION == published


def test_privacy_policy_states_the_alert_history_retention() -> None:
    """The policy must say how long alert history is kept, as the prune enforces it."""
    policy = json.dumps(json.loads(LEGAL_DOCUMENTS.read_text(encoding="utf-8"))["documents"])

    assert f"Alert history: {ALERT_LOG_RETENTION_DAYS} days" in policy


class TestRegistrationTerms:
    """POST /auth/register requires the current terms."""

    @pytest.mark.parametrize("terms", [None, STALE_VERSION])
    def test_refuses_missing_or_stale_terms(
        self, client: TestClient, db: Session, terms: str | None
    ) -> None:
        body = {"email": "terms@example.com", "password": PASSWORD}
        if terms is not None:
            body["terms_version"] = terms

        response = client.post("/auth/register", json=body)

        _assert_terms_refused(response)
        assert _user(db, "terms@example.com") is None

    def test_records_the_version_and_when(self, client: TestClient, db: Session) -> None:
        response = client.post(
            "/auth/register",
            json={"email": "ok@example.com", "password": PASSWORD, "terms_version": TERMS_VERSION},
        )

        assert response.json()["data"]["content"]["terms_version"] == TERMS_VERSION
        user = _user(db, "ok@example.com")
        assert user is not None
        assert user.terms_version == TERMS_VERSION
        assert user.terms_accepted_at is not None

    def test_login_returns_the_version_last_accepted(self, client: TestClient, db: Session) -> None:
        register_user(client, email="back@example.com")

        response = client.post(
            "/auth/login", json={"email": "back@example.com", "password": PASSWORD}
        )

        assert response.json()["data"]["content"]["terms_version"] == TERMS_VERSION

    def test_login_returns_null_for_an_account_that_never_accepted(
        self, client: TestClient, db: Session
    ) -> None:
        register_user(client, email="old@example.com")
        user = _user(db, "old@example.com")
        assert user is not None
        user.terms_version = None
        db.flush()

        response = client.post(
            "/auth/login", json={"email": "old@example.com", "password": PASSWORD}
        )

        assert response.json()["data"]["content"]["terms_version"] is None


class TestAcceptTerms:
    """POST /auth/terms."""

    def test_records_acceptance_of_the_current_version(
        self, client: TestClient, db: Session
    ) -> None:
        headers = register_user(client, email="accept@example.com")
        user = _user(db, "accept@example.com")
        assert user is not None
        user.terms_version = STALE_VERSION
        db.flush()

        response = client.post(
            "/auth/terms", json={"terms_version": TERMS_VERSION}, headers=headers
        )

        assert response.status_code == 200
        content = response.json()["data"]["content"]
        assert content["terms_version"] == TERMS_VERSION
        assert content["terms_accepted_at"]
        db.refresh(user)
        assert user.terms_version == TERMS_VERSION

    @pytest.mark.parametrize("body", [{}, {"terms_version": STALE_VERSION}])
    def test_refuses_missing_or_stale_terms(
        self, client: TestClient, auth_headers: dict[str, str], body: dict[str, str]
    ) -> None:
        _assert_terms_refused(client.post("/auth/terms", json=body, headers=auth_headers))

    def test_requires_a_user_token(self, client: TestClient) -> None:
        response = client.post("/auth/terms", json={"terms_version": TERMS_VERSION})

        assert response.status_code == 401


@pytest.fixture
def device_log(caplog: pytest.LogCaptureFixture) -> Generator[pytest.LogCaptureFixture, None, None]:
    """Capture the device service log, which does not propagate to the root logger."""
    logger = logging.getLogger("device_service")
    logger.addHandler(caplog.handler)
    caplog.set_level(logging.DEBUG, logger="device_service")
    yield caplog
    logger.removeHandler(caplog.handler)


class TestGuestTerms:
    """POST /devices/register without a user token requires the current terms."""

    @pytest.mark.parametrize("terms", [None, STALE_VERSION])
    def test_refuses_a_guest_without_current_terms(
        self, client: TestClient, auth_headers: dict[str, str], terms: str | None
    ) -> None:
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)

        response = client.post(
            "/devices/register", json=device_payload(invite_code=code, terms_version=terms)
        )

        _assert_terms_refused(response)

    def test_checks_the_terms_before_placing_the_guest(
        self, client: TestClient, db: Session, auth_headers: dict[str, str]
    ) -> None:
        """Service level, since a refused request rolls back the test's own setup."""
        register_device(client, auth_headers)
        code = create_invite(client, auth_headers)
        before = _device_count(db)

        with pytest.raises(TermsNotAcceptedError):
            device_registrar(db).register_device(
                None, DeviceDetails(**device_payload(invite_code=code, terms_version=None))
            )

        assert _device_count(db) == before
        invite = db.execute(select(NetworkInvite)).scalar_one()
        assert invite.redeemed_at is None

    def test_records_the_terms_on_the_guest_device(
        self, client: TestClient, db: Session, auth_headers: dict[str, str]
    ) -> None:
        register_device(client, auth_headers)
        guest = register_device(client, None, invite_code=create_invite(client, auth_headers))

        device = db.get(Device, uuid.UUID(guest["device_id"]))
        assert device is not None
        assert device.terms_version == TERMS_VERSION
        assert device.terms_accepted_at is not None

    def test_an_owned_device_ignores_the_field(
        self, client: TestClient, db: Session, auth_headers: dict[str, str]
    ) -> None:
        owned = register_device(client, auth_headers, terms_version=None)

        device = db.get(Device, uuid.UUID(owned["device_id"]))
        assert device is not None
        assert device.terms_version is None

    def test_a_refused_guest_leaves_no_bssid_in_the_log(
        self, client: TestClient, device_log: pytest.LogCaptureFixture
    ) -> None:
        for body in (device_payload(), device_payload(terms_version=None)):
            client.post("/devices/register", json=body)

        assert device_log.records, "the invite refusal should still be logged"
        assert all(VALID_MAC not in record.getMessage() for record in device_log.records)
