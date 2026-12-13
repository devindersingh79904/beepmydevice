"""Starlette internals the test suite reads (``tests/conftest.py::receive_frame``).

``receive_frame`` bounds a WebSocket read with a deadline, which the public
``WebSocketTestSession`` API cannot do, by reading its private ``_send_rx``
stream and ``_raise_on_close``. Starlette is pinned in requirements.txt for
that reason; these tests fail loudly, naming the attribute, if an upgrade
removes one, rather than letting every WebSocket test fail obscurely.
"""

import re
from importlib.metadata import version
from pathlib import Path

from starlette.applications import Starlette
from starlette.routing import WebSocketRoute
from starlette.testclient import TestClient
from starlette.websockets import WebSocket

REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements.txt"
# What receive_frame touches on a WebSocketTestSession.
USED_ATTRIBUTES = ("_send_rx", "_raise_on_close", "portal")


async def _accept(websocket: WebSocket) -> None:
    await websocket.accept()
    await websocket.close()


def test_the_installed_starlette_is_the_pinned_one() -> None:
    pinned = re.search(r"^starlette==(\S+)$", REQUIREMENTS.read_text("utf-8"), re.MULTILINE)

    assert pinned is not None, "starlette is not pinned in requirements.txt"
    assert version("starlette") == pinned.group(1)


def test_the_test_session_still_has_the_attributes_receive_frame_reads() -> None:
    app = Starlette(routes=[WebSocketRoute("/ws", _accept)])

    with TestClient(app).websocket_connect("/ws") as socket:
        missing = [name for name in USED_ATTRIBUTES if not hasattr(socket, name)]

    assert not missing, (
        f"starlette {version('starlette')} removed {missing}; "
        "update tests/conftest.py::receive_frame before upgrading"
    )
    assert callable(socket._raise_on_close)  # pylint: disable=protected-access
    assert callable(socket._send_rx.receive)  # pylint: disable=protected-access
