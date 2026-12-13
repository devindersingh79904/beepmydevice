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


class TestOneHandlerPerFile:
    """Every logger of a process shares one handler, so the process never blocks itself."""

    def test_the_same_path_gives_the_same_handler(self, tmp_path: Path) -> None:
        path = tmp_path / "shared.log"

        first = build_file_handler(path)
        second = build_file_handler(tmp_path / "." / "shared.log")

        assert first is second
        first.close()

    def test_two_loggers_on_one_file_rotate(self, tmp_path: Path) -> None:
        """Before: each logger had its own handler, and every rotation hit WinError 32."""
        path = tmp_path / "beepmydevice.log"
        handler = build_file_handler(path)
        handler.maxBytes = 1
        loggers = [logging.getLogger(f"test-shared-{tmp_path.name}-{index}") for index in (1, 2)]
        for log in loggers:
            log.propagate = False
            log.addHandler(build_file_handler(path))

        for index in range(RECORDS):
            loggers[index % 2].warning(f"record {index}")
        handler.flush()

        assert Path(f"{path}.1").exists()
        for log in loggers:
            log.removeHandler(handler)
        handler.close()

    def test_a_rotation_blocked_by_another_process_is_reported_once(
        self,
        file_logger: tuple[logging.Logger, logging.Handler, Path],
        monkeypatch: pytest.MonkeyPatch,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        log, handler, path = file_logger
        clock = [0.0]
        monkeypatch.setattr(logger_module.time, "monotonic", lambda: clock[0])
        monkeypatch.setattr(handler, "rotate", _locked)

        for _ in range(3):
            log.warning("still blocked")
            clock[0] += logger_module.LOG_ROLLOVER_RETRY_SECONDS + 1

        assert capsys.readouterr().err.count(str(path)) == 1
