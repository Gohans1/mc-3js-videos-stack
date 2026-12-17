from __future__ import annotations

import errno
import json
import os
import time
import uuid
from pathlib import Path

_RETRY_ERRNOS = {errno.EPERM, errno.EACCES, errno.EBUSY}


def replace_with_retry(src: Path, dst: Path, attempts: int = 20, delay_s: float = 0.05) -> None:
    for i in range(attempts):
        try:
            os.replace(src, dst)
            return
        except OSError as exc:
            is_retryable = (
                isinstance(exc, PermissionError)
                or exc.errno in _RETRY_ERRNOS
                or getattr(exc, "winerror", None) in (5, 32)
            )
            if i == attempts - 1 or not is_retryable:
                raise
            time.sleep(delay_s)


def write_json_atomic(path: Path, data: object, *, indent: int | None = 1) -> None:
    if path.is_symlink():
        raise ValueError(f"refusing to overwrite symlink: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{uuid.uuid4().hex[:8]}.part")
    payload = json.dumps(data, indent=indent, allow_nan=False, ensure_ascii=False)
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(payload)
        replace_with_retry(tmp, path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise
