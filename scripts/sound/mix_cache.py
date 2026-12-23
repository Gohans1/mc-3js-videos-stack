"""What the mix keeps between runs in the film's renders/mix_cache/: processed clips, built mixes and sound lengths, each under a
key of everything that shapes it. An entry is renamed into place whole, so a killed run or two at once leave no half entry, and
ends in the sha256 of what comes before it, so one a power cut or a disk spoiled is made again instead of used."""
import contextlib
import hashlib
import json
import os
import subprocess
import sys
import time
from functools import cache
from pathlib import Path

import spawn

KEEP_BYTES = 256 * 1024**2
STALE_TMP_S = 3600
DIGEST_BYTES = hashlib.sha256().digest_size


def key(*parts):
    return hashlib.sha256(json.dumps(parts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:32]


def identity(path):
    stat = os.stat(path)
    return [str(Path(path).resolve()), stat.st_size, stat.st_mtime_ns]


def unchanged(path, was):
    """Whether the file is still the one identity() described."""
    try:
        return identity(path) == was
    except OSError:
        return False


def content(path):
    with open(path, "rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


@cache
def _content_once(path, size, mtime_ns):
    return content(path)


def sound_identity(path):
    """A sound by its bytes, because a copy keeps size and mtime and the vault was written in batches: two different sounds
    can share both. Read once per path, size and mtime in a run."""
    stat = os.stat(path)
    return [str(Path(path).resolve()), _content_once(str(path), stat.st_size, stat.st_mtime_ns)]


def sound_unchanged(path, was):
    """Reads the file again: one swapped during a build can keep its size and mtime."""
    try:
        return [str(Path(path).resolve()), content(path)] == was
    except OSError:
        return False


@cache
def code_stamp(path):
    return content(path)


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

    def get(self, name):
        """The entry's bytes, or None: not kept, not to be taken (fresh), or damaged."""
        return None if self.fresh else self._read(name)

    def _read(self, name):
        if self.folder is None:
            return None
        path = self.folder / name
        try:
            kept = path.read_bytes()
        except OSError:
            return None
        data, digest = kept[:-DIGEST_BYTES], kept[-DIGEST_BYTES:]
        if hashlib.sha256(data).digest() != digest:
            print(f"renders/mix_cache/{name} is damaged: making it again", file=sys.stderr)
            with contextlib.suppress(OSError):
                path.unlink()
            return None
        with contextlib.suppress(OSError):
            os.utime(path)
        return data

    def take(self, name, dest):
        """The entry written to dest: a copy, so that whatever later writes over dest leaves the entry whole."""
        data = self.get(name)
        if data is None:
            return False
        try:
            Path(dest).write_bytes(data)
        except OSError:
            return False
        return True

    def keep(self, name, source):
        with contextlib.suppress(OSError):
            self.put(name, Path(source).read_bytes())

    def put(self, name, data):
        """A full disk or an entry another mix is reading costs the next run some time, never this one its mix."""
        if self.folder is None:
            return
        tmp = self.folder / f".{name}.{os.getpid()}.tmp"
        with contextlib.suppress(OSError):
            self.folder.mkdir(parents=True, exist_ok=True)
            try:
                tmp.write_bytes(data + hashlib.sha256(data).digest())
                os.replace(tmp, self.folder / name)
                self.added = True
            finally:
                tmp.unlink(missing_ok=True)

    def _read_lengths(self):
        try:
            data = json.loads(self._read("lengths") or b"{}")
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def length(self, path, measure, *measured_by):
        """A sound file's seconds, measured once per path, content and measured_by."""
        was = sound_identity(path)
        entry = key(was, measured_by)
        if self._lengths is None:
            self._lengths = self._read_lengths()
        if not self.fresh and isinstance(self._lengths.get(entry), float):
            return self._lengths[entry]
        value = measure()
        if sound_unchanged(path, was):
            self._lengths = {**self._read_lengths(), **self._lengths, entry: value}
            self.put("lengths", json.dumps(self._lengths).encode())
        return value

    def prune(self):
        """The least recently used entries go once all of them pass KEEP_BYTES."""
        if not self.added:
            return
        try:
            paths = list(self.folder.iterdir())
        except OSError:
            return
        entries = []
        for path in paths:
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
