"""Sessions: refresh rotation, reuse detection and every revocation path (SEC-004, FEAT-003).

Revocation lives in ``auth_sessions``, never in process memory, so it holds
for every worker and across a restart; ``TestRevocationIsPersistent`` checks
that with a fresh app lifespan and a fresh service.
"""

import hashlib
import hmac
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from starlette.websockets import WebSocketDisconnect

from src.config import settings
from src.main import app
from src.middleware.rate_limit import limiter
from src.models.auth_session import AuthSession
from src.routes.websocket import close_ended_sessions, manager
from src.services import session_service
from src.services.session_service import SessionService, TokenInvalidError
from src.services.websocket_manager import WS_POLICY_VIOLATION
from src.utils.constants import (
    ACCESS_TOKEN_EXPIRE_MINUTES,
    REFRESH_KDF_LABEL,
    REFRESH_REUSE_GRACE_SECONDS,
    REFRESH_SECRET_PURPOSE,
    REFRESH_TOKEN_EXPIRE_DAYS,
    TERMS_VERSION,
    ErrorCode,
    WsEvent,
)
from tests.conftest import receive_frame, shared_scope

PASSWORD = "CorrectHorse9"
NEW_PASSWORD = "BatteryStaple7"
STATUS_PATH = "/ws/status"


def _codes(response: Any) -> list[str]:
    return [error["code"] for error in response.json()["errors"]]


def _sign_up(client: TestClient, email: str | None = None) -> dict[str, Any]:
    """Register and return the credentials block."""
    response = client.post(
        "/auth/register",
        json={
            "email": email or f"s-{uuid.uuid4().hex[:10]}@example.com",
            "password": PASSWORD,
            "terms_version": TERMS_VERSION,
        },
    )
    assert response.status_code == 201, response.text
    content: dict[str, Any] = response.json()["data"]["content"]
    return content


def _sign_in(client: TestClient, email: str, password: str = PASSWORD) -> dict[str, Any]:
    response = client.post("/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    content: dict[str, Any] = response.json()["data"]["content"]
    return content


def _bearer(credentials: dict[str, Any]) -> dict[str, str]:
    return {"Authorization": f"Bearer {credentials['token']}"}


def _refresh(client: TestClient, refresh_token: str) -> Any:
    return client.post("/auth/refresh", json={"refresh_token": refresh_token})


def _authenticates(client: TestClient, credentials: dict[str, Any]) -> bool:
    return client.get("/auth/preferences", headers=_bearer(credentials)).status_code == 200


def _two_sessions(client: TestClient) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """One account signed in twice: (email, first, second)."""
    email = f"two-{uuid.uuid4().hex[:10]}@example.com"
    first = _sign_up(client, email)
    return email, first, _sign_in(client, email)


def _past_the_grace_window(db: Session, refresh_token: str) -> None:
    """Move the session's last rotation back beyond REFRESH_REUSE_GRACE_SECONDS."""
    session_id = uuid.UUID(refresh_token.split(".")[0])
    db.execute(
        update(AuthSession)
        .where(AuthSession.session_id == session_id)
        .values(
            rotated_at=datetime.now(timezone.utc)
            - timedelta(seconds=REFRESH_REUSE_GRACE_SECONDS + 1)
        )
    )


def _socket_closed(socket: Any) -> int:
    with pytest.raises(WebSocketDisconnect) as closed:
        receive_frame(socket)
    return int(closed.value.code)


class TestIssuedTokens:
    """What register and login hand out (D5)."""

    def test_a_short_access_token_and_a_seven_day_refresh_token(self, client: TestClient) -> None:
        issued = _sign_up(client)
        now = datetime.now(timezone.utc)

        access_left = datetime.fromisoformat(issued["expires_at"]) - now
        refresh_left = datetime.fromisoformat(issued["refresh_expires_at"]) - now

        assert access_left <= timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES)
        assert access_left > timedelta(minutes=ACCESS_TOKEN_EXPIRE_MINUTES - 1)
        assert REFRESH_TOKEN_EXPIRE_DAYS == 7
        assert timedelta(days=6) < refresh_left <= timedelta(days=7)
        # "<session_id>.<secret>"
        session_part, _, secret = issued["refresh_token"].partition(".")
        assert uuid.UUID(session_part) and secret

    def test_each_sign_in_is_its_own_session(self, client: TestClient, db: Session) -> None:
        _email, first, _second = _two_sessions(client)

        count = db.scalar(
            select(func.count()).where(AuthSession.user_id == uuid.UUID(first["user_id"]))
        )

        assert count == 2


class TestRefresh:
    """POST /auth/refresh: rotation and reuse detection (FEAT-003)."""

    def test_returns_new_tokens_that_authenticate(self, client: TestClient) -> None:
        issued = _sign_up(client)

        response = _refresh(client, issued["refresh_token"])

        assert response.status_code == 200, response.text
        renewed = response.json()["data"]["content"]
        assert renewed["refresh_token"] != issued["refresh_token"]
        assert renewed["terms_version"] == TERMS_VERSION
        assert _authenticates(client, renewed)

    def test_a_used_refresh_token_ends_the_whole_session(
        self, client: TestClient, db: Session
    ) -> None:
        """Reuse after the grace window means a copy exists: neither holder keeps the session."""
        issued = _sign_up(client)
        renewed = _refresh(client, issued["refresh_token"]).json()["data"]["content"]
        _past_the_grace_window(db, renewed["refresh_token"])

        replay = _refresh(client, issued["refresh_token"])

        assert replay.status_code == 401
        assert _codes(replay) == [ErrorCode.TOKEN_INVALID.value]
        assert _refresh(client, renewed["refresh_token"]).status_code == 401
        assert not _authenticates(client, renewed)

    def test_reuse_ends_only_that_session(self, client: TestClient, db: Session) -> None:
        _email, first, second = _two_sessions(client)
        renewed = _refresh(client, first["refresh_token"]).json()["data"]["content"]
        _past_the_grace_window(db, renewed["refresh_token"])

        assert _refresh(client, first["refresh_token"]).status_code == 401

        assert _authenticates(client, second)


class TestRefreshGraceWindow:
    """A refresh whose response was lost, retried at once, keeps the session (FEAT-003)."""

    def test_a_retry_within_the_window_returns_the_same_pair(self, client: TestClient) -> None:
        issued = _sign_up(client)
        renewed = _refresh(client, issued["refresh_token"]).json()["data"]["content"]

        retried = _refresh(client, issued["refresh_token"])

        assert retried.status_code == 200, retried.text
        again = retried.json()["data"]["content"]
        for field in ("token", "expires_at", "refresh_token", "refresh_expires_at"):
            assert again[field] == renewed[field], field
        assert _authenticates(client, again)

    def test_the_pair_from_the_retry_rotates_normally(self, client: TestClient) -> None:
        issued = _sign_up(client)
        _refresh(client, issued["refresh_token"])
        again = _refresh(client, issued["refresh_token"]).json()["data"]["content"]

        next_pair = _refresh(client, again["refresh_token"])

        assert next_pair.status_code == 200, next_pair.text
        assert next_pair.json()["data"]["content"]["refresh_token"] != again["refresh_token"]

    def test_a_secret_two_rotations_old_still_ends_the_session(self, client: TestClient) -> None:
        """Only the secret the last rotation superseded is forgiven, never an older one."""
        issued = _sign_up(client)
        second = _refresh(client, issued["refresh_token"]).json()["data"]["content"]
        third = _refresh(client, second["refresh_token"]).json()["data"]["content"]

        replay = _refresh(client, issued["refresh_token"])

        assert replay.status_code == 401
        assert _codes(replay) == [ErrorCode.TOKEN_INVALID.value]
        assert not _authenticates(client, third)

    def test_a_retry_after_the_window_ends_the_session(
        self, client: TestClient, db: Session
    ) -> None:
        issued = _sign_up(client)
        renewed = _refresh(client, issued["refresh_token"]).json()["data"]["content"]
        _past_the_grace_window(db, renewed["refresh_token"])

        assert _refresh(client, issued["refresh_token"]).status_code == 401
        assert not _authenticates(client, renewed)

    def test_the_first_sign_in_secret_has_no_predecessor_to_forgive(
        self, client: TestClient
    ) -> None:
        """A never-rotated session has no superseded secret: a wrong one ends it."""
        issued = _sign_up(client)
        session_part = issued["refresh_token"].split(".")[0]

        assert _refresh(client, f"{session_part}.not-the-secret").status_code == 401
        assert not _authenticates(client, issued)

    def test_a_retry_spanning_a_secret_key_rotation_ends_the_session(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Rotating SECRET_KEY changes the refresh subkey, so a retry across it is reuse."""
        issued = _sign_up(client)
        _refresh(client, issued["refresh_token"])
        monkeypatch.setattr(settings, "SECRET_KEY", settings.SECRET_KEY + "-rotated")

        assert _refresh(client, issued["refresh_token"]).status_code == 401

    def test_refresh_derivations_use_a_subkey_not_the_secret_key(self) -> None:
        expected = hmac.new(
            settings.SECRET_KEY.encode("utf-8"), REFRESH_KDF_LABEL, hashlib.sha256
        ).digest()
        direct = hmac.new(
            settings.SECRET_KEY.encode("utf-8"),
            REFRESH_SECRET_PURPOSE + b"secret",
            hashlib.sha256,
        ).digest()

        assert session_service._refresh_kdf_key(settings.SECRET_KEY) == expected
        assert session_service._derive(REFRESH_SECRET_PURPOSE, "secret") != direct

    def test_a_retry_whose_successor_does_not_derive_from_it_is_reuse(
        self, client: TestClient, db: Session
    ) -> None:
        """The stored successor must be the one derived from the retried secret."""
        issued = _sign_up(client)
        renewed = _refresh(client, issued["refresh_token"]).json()["data"]["content"]
        session_id = uuid.UUID(renewed["refresh_token"].split(".")[0])
        db.execute(
            update(AuthSession)
            .where(AuthSession.session_id == session_id)
            .values(refresh_token_hash="0" * 64)
        )

        assert _refresh(client, issued["refresh_token"]).status_code == 401

    def test_a_session_unused_past_its_lifetime_is_expired(
        self, client: TestClient, db: Session
    ) -> None:
        issued = _sign_up(client)
        db.execute(
            update(AuthSession).values(expires_at=datetime.now(timezone.utc) - timedelta(seconds=1))
        )

        response = _refresh(client, issued["refresh_token"])

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_EXPIRED.value]

    @pytest.mark.parametrize("token", ["garbage", f"{uuid.uuid4()}.secret", "."])
    def test_a_malformed_or_unknown_token_is_invalid(self, client: TestClient, token: str) -> None:
        response = _refresh(client, token)

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_INVALID.value]

    def test_an_access_token_from_before_sessions_is_refused(self, client: TestClient) -> None:
        """Tokens of the old scheme name no session; their holders sign in again."""
        import jwt  # pylint: disable=import-outside-toplevel

        legacy = jwt.encode(
            {
                "sub": str(uuid.uuid4()),
                "type": "user",
                "exp": datetime.now(timezone.utc) + timedelta(days=1),
            },
            settings.SECRET_KEY,
            algorithm=settings.JWT_ALGORITHM,
        )

        response = client.get("/auth/preferences", headers={"Authorization": f"Bearer {legacy}"})

        assert response.status_code == 401
        assert _codes(response) == [ErrorCode.TOKEN_INVALID.value]


class TestRevocationPaths:
    """Every way a session ends, for the access token, the refresh token and the socket."""

    def test_logout_ends_the_access_and_refresh_tokens(self, client: TestClient) -> None:
        issued = _sign_up(client)

        assert client.post("/auth/logout", headers=_bearer(issued)).status_code == 200

        assert not _authenticates(client, issued)
        assert _refresh(client, issued["refresh_token"]).status_code == 401

    def test_logout_with_an_expired_access_token_still_ends_the_session(
        self, client: TestClient, db: Session
    ) -> None:
        issued = _sign_up(client)
        session_id = uuid.UUID(issued["refresh_token"].split(".")[0])
        stale = SessionService(db)._sign(  # pylint: disable=protected-access
            db.get(AuthSession, session_id),  # type: ignore[arg-type]
            "any-secret",
            datetime.now(timezone.utc) - timedelta(hours=1),
            datetime.now(timezone.utc) - timedelta(minutes=1),
        )

        client.post("/auth/logout", headers={"Authorization": f"Bearer {stale}"})

        assert _refresh(client, issued["refresh_token"]).status_code == 401

    def test_logout_leaves_the_accounts_other_sessions(self, client: TestClient) -> None:
        _email, first, second = _two_sessions(client)

        client.post("/auth/logout", headers=_bearer(first))

        assert _authenticates(client, second)

    def test_logout_all_ends_every_session_and_socket(self, client: TestClient) -> None:
        _email, first, second = _two_sessions(client)
        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(second["token"])
            assert receive_frame(socket)["type"] == WsEvent.SUBSCRIBED.value

            assert client.post("/auth/logout-all", headers=_bearer(first)).status_code == 200

            assert _socket_closed(socket) == WS_POLICY_VIOLATION
        assert not _authenticates(client, first)
        assert not _authenticates(client, second)

    def test_logout_closes_that_sessions_socket(self, client: TestClient) -> None:
        issued = _sign_up(client)
        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(issued["token"])
            receive_frame(socket)

            client.post("/auth/logout", headers=_bearer(issued))

            assert _socket_closed(socket) == WS_POLICY_VIOLATION

    def test_password_change_ends_every_other_session(self, client: TestClient) -> None:
        _email, first, second = _two_sessions(client)
        with (
            client.websocket_connect(STATUS_PATH) as own,
            client.websocket_connect(STATUS_PATH) as other,
        ):
            own.send_text(first["token"])
            receive_frame(own)
            other.send_text(second["token"])
            receive_frame(other)

            response = client.put(
                "/auth/change-password",
                json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
                headers=_bearer(first),
            )

            assert response.status_code == 200, response.text
            assert _socket_closed(other) == WS_POLICY_VIOLATION
            assert manager.session_ids() == {uuid.UUID(first["refresh_token"].split(".")[0])}
        assert _authenticates(client, first)
        assert not _authenticates(client, second)
        assert _refresh(client, second["refresh_token"]).status_code == 401

    def test_password_reset_ends_every_session(self, client: TestClient, db: Session) -> None:
        from src.services.factories import (  # pylint: disable=import-outside-toplevel
            password_service,
        )

        email, first, second = _two_sessions(client)
        issued = password_service(db).begin_password_reset(email)
        assert issued is not None

        response = client.post(
            "/auth/reset-password", json={"token": issued[1], "new_password": NEW_PASSWORD}
        )

        assert response.status_code == 200, response.text
        assert not _authenticates(client, first)
        assert not _authenticates(client, second)
        assert _refresh(client, first["refresh_token"]).status_code == 401
        assert _authenticates(client, _sign_in(client, email, NEW_PASSWORD))

    def test_account_deletion_removes_its_sessions(self, client: TestClient, db: Session) -> None:
        issued = _sign_up(client)

        client.request(
            "DELETE", "/auth/account", json={"password": PASSWORD}, headers=_bearer(issued)
        )

        remaining = db.scalar(
            select(func.count()).where(AuthSession.user_id == uuid.UUID(issued["user_id"]))
        )
        assert remaining == 0
        assert _refresh(client, issued["refresh_token"]).status_code == 401


class TestRevocationIsPersistent:
    """Nothing about a revocation lives in process memory (SEC-004, BE-020)."""

    def test_a_signed_out_token_stays_dead_after_a_restart(
        self, client: TestClient, db: Session
    ) -> None:
        issued = _sign_up(client)
        client.post("/auth/logout", headers=_bearer(issued))
        session_id = uuid.UUID(issued["refresh_token"].split(".")[0])

        # A restart: a new app lifespan, new in-memory state, a new service.
        limiter.reset()
        with TestClient(app) as restarted:
            assert not _authenticates(restarted, issued)
            assert _refresh(restarted, issued["refresh_token"]).status_code == 401
        assert db.get(AuthSession, session_id) is None
        with pytest.raises(TokenInvalidError):
            SessionService(db).verify(issued["token"])

    def test_a_live_session_survives_a_restart(self, client: TestClient) -> None:
        issued = _sign_up(client)

        with TestClient(app) as restarted:
            assert _authenticates(restarted, issued)


class TestSocketRecheck:
    """SEC-015: sockets are bound to their session and rechecked periodically."""

    def test_a_socket_whose_session_ended_elsewhere_is_closed(
        self, client: TestClient, db: Session
    ) -> None:
        issued = _sign_up(client)
        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(issued["token"])
            receive_frame(socket)
            # Ended without the API, e.g. it expired: only the recheck can notice.
            db.execute(
                update(AuthSession).values(
                    expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)
                )
            )

            assert client.portal is not None
            closed = client.portal.call(close_ended_sessions, shared_scope(db))

            assert closed == 1
            assert _socket_closed(socket) == WS_POLICY_VIOLATION

    def test_a_socket_whose_session_is_open_stays(self, client: TestClient, db: Session) -> None:
        issued = _sign_up(client)
        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(issued["token"])
            receive_frame(socket)

            assert client.portal is not None
            assert client.portal.call(close_ended_sessions, shared_scope(db)) == 0

    def test_too_many_unauthenticated_sockets_are_refused(
        self, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(manager, "reserve_pending", lambda: False)

        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(STATUS_PATH):
                pass

        assert refused.value.code == WS_POLICY_VIOLATION

    def test_the_pending_slot_is_given_back(self, client: TestClient) -> None:
        issued = _sign_up(client)
        before = manager._pending  # pylint: disable=protected-access

        with client.websocket_connect(STATUS_PATH) as socket:
            socket.send_text(issued["token"])
            receive_frame(socket)
            assert manager._pending == before  # pylint: disable=protected-access
