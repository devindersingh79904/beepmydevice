"""The optional log file (R-013): a rotation another process blocks must not storm stderr."""

import logging
from collections.abc import Iterator
from pathlib import Path

import pytest

from src.utils import logger as logger_module
from src.utils.logger import build_file_handler

RECORDS = 5


@pytest.fixture
def file_logger(tmp_path: Path) -> Iterator[tuple[logging.Logger, logging.Handler, Path]]:
    """A logger writing only to a fresh log file that rotates after a few bytes."""
    path = tmp_path / "beepmydevice.log"
    handler = build_file_handler(path)
    handler.maxBytes = 1
    log = logging.getLogger(f"test-r013-{tmp_path.name}")
    log.propagate = False
    log.addHandler(handler)
    yield log, handler, path
    log.removeHandler(handler)
    handler.close()


def _locked(_source: str, _destination: str) -> None:
    """What Windows answers when another process holds the file open (WinError 32)."""
    raise PermissionError(32, "The process cannot access the file")


class TestBlockedRotation:
    """Two processes on one file (pytest beside a dev server): the rename fails."""

    def test_keeps_logging_with_one_notice_and_no_traceback(
        self,
        file_logger: tuple[logging.Logger, logging.Handler, Path],
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        log, handler, path = file_logger
        monkeypatch.setattr(handler, "rotate", _locked)

        for index in range(RECORDS):
            log.warning(f"record {index}")
        handler.flush()

        err = capsys.readouterr().err
        assert "Traceback" not in err
        assert err.count(str(path)) == 1
        written = path.read_text(encoding="utf-8")
        assert all(f"record {index}" in written for index in range(RECORDS))

    def test_tries_again_after_the_retry_interval(
        self,
        file_logger: tuple[logging.Logger, logging.Handler, Path],
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        log, handler, path = file_logger
        clock = [0.0]
        monkeypatch.setattr(logger_module.time, "monotonic", lambda: clock[0])
        monkeypatch.setattr(handler, "rotate", _locked)
        log.warning("blocked")
        monkeypatch.undo()

        clock[0] += logger_module.LOG_ROLLOVER_RETRY_SECONDS + 1
        monkeypatch.setattr(logger_module.time, "monotonic", lambda: clock[0])
        log.warning("rotated")
        handler.flush()

        capsys.readouterr()
        assert Path(f"{path}.1").exists()
