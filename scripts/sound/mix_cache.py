"""What the mix keeps between runs in the film's renders/mix_cache/: processed clips, built mixes and sound lengths, each under a
key of everything that shapes it. An entry is renamed into place whole, so a killed run or two at once leave no half entry."""
import hashlib
import json
import os
import shutil
import subprocess
import time
from functools import cache
from pathlib import Path

import spawn

KEEP_BYTES = 512 * 1024**2
STALE_TMP_S = 3600


def key(*parts):
    return hashlib.sha256(json.dumps(parts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:32]


def identity(path):
    stat = os.stat(path)
    return [str(Path(path).resolve()), stat.st_size, stat.st_mtime_ns]


@cache
def code_stamp(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


@cache
def ffmpeg_version():
    done = spawn.run(["ffmpeg", "-version"], stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace",
                     check=True, timeout=120)
    return done.stdout.splitlines()[0]


class MixCache:
    """folder None keeps nothing. fresh: take nothing that was kept, keep what is made again."""

    def __init__(self, folder):
        self.folder = None if folder is None else Path(folder)
        self.fresh = False
        self.added = False
        self._lengths = None

    def take(self, name, dest):
        """A copy of the entry at dest; a copy, so that whatever later writes over dest leaves the entry whole."""
        if self.folder is None or self.fresh:
            return False
        try:
            shutil.copyfile(self.folder / name, dest)
            os.utime(self.folder / name)
            return True
        except OSError:
            return False

    def keep(self, name, source):
        self._write(name, lambda tmp: shutil.copyfile(source, tmp))

    def _write(self, name, fill):
        """A full disk or an entry another mix is reading costs the next run some time, never this one its mix."""
        if self.folder is None:
            return
        tmp = self.folder / f".{name}.{os.getpid()}.tmp"
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            try:
                fill(tmp)
                os.replace(tmp, self.folder / name)
                self.added = True
            finally:
                tmp.unlink(missing_ok=True)
        except OSError:
            pass

    def _read_lengths(self):
        if self.folder is None:
            return {}
        try:
            data = json.loads((self.folder / "lengths.json").read_text(encoding="utf8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def length(self, path, measure):
        """A sound file's seconds, measured once per path, size and mtime."""
        entry = key(identity(path))
        if self._lengths is None:
            self._lengths = self._read_lengths()
        if not self.fresh and isinstance(self._lengths.get(entry), float):
            return self._lengths[entry]
        value = measure()
        self._lengths = {**self._read_lengths(), **self._lengths, entry: value}
        self._write("lengths.json", lambda tmp: tmp.write_text(json.dumps(self._lengths), encoding="utf8"))
        return value

    def prune(self):
        """The least recently used entries go once all of them pass KEEP_BYTES."""
        if not self.added:
            return
        entries = []
        for path in self.folder.iterdir():
            try:
                stat = path.stat()
                if not path.name.endswith(".tmp"):
                    entries.append((stat.st_mtime, stat.st_size, path))
                elif time.time() - stat.st_mtime > STALE_TMP_S:
                    path.unlink()
            except OSError:
                pass
        total = 0
        for _, size, path in sorted(entries, reverse=True):
            total += size
            if total > KEEP_BYTES:
                try:
                    path.unlink()
                except OSError:
                    pass
