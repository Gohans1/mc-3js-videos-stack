from __future__ import annotations

import errno
import os
import shutil
import subprocess
import time
from pathlib import Path

_RETRY_ERRNOS = {errno.EPERM, errno.EACCES, errno.EBUSY}


def _retry_windows_fs(op, attempts: int = 20, delay_s: float = 0.05) -> None:
    for attempt in range(attempts):
        try:
            op()
            return
        except OSError as exc:
            if isinstance(exc, FileExistsError):
                raise
            is_retryable = (
                isinstance(exc, PermissionError)
                or exc.errno in _RETRY_ERRNOS
                or getattr(exc, "winerror", None) in (5, 32)
            )
            if attempt + 1 >= attempts or not is_retryable:
                raise
            time.sleep(delay_s)


def replace_with_retry(src: Path, dst: Path, attempts: int = 20, delay_s: float = 0.05) -> None:
    src_path = Path(src)
    _retry_windows_fs(lambda: src_path.replace(dst), attempts=attempts, delay_s=delay_s)


def rename_with_retry(src: Path, dst: Path, attempts: int = 20, delay_s: float = 0.05) -> None:
    src_path = Path(src)
    _retry_windows_fs(lambda: src_path.rename(dst), attempts=attempts, delay_s=delay_s)


def write_text_atomic(
    path: Path,
    text: str,
    *,
    encoding: str = "utf-8",
    pending: Path | None = None,
) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = Path(pending) if pending is not None else target.with_name(f"{target.name}.{os.getpid()}.tmp")
    try:
        tmp.write_text(text, encoding=encoding)
        replace_with_retry(tmp, target)
    finally:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass


def write_timeline(path, text):
    writer = Path(__file__).resolve().parents[2] / "packages/live-studio/src/tool-write.ts"
    subprocess.run(
        [shutil.which("bun") or "bun", str(writer), str(Path(path).resolve())],
        input=text,
        encoding="utf-8",
        check=True,
        timeout=120,
    )
