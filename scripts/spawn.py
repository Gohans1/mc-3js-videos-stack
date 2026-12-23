"""Where the sound and review scripts start ffmpeg, ffprobe and rubberband. Short of memory, Windows can fail to create the process behind a
scoop shim: the shim says so and exits, and the same start a moment later works."""
import subprocess
import sys
import time

SHIM_FAILED = "Shim: Could not create process"
RETRY_WAIT_S = 1


def shim_failed(returncode, stderr):
    """Whether a start is worth one more try. Give it all of stderr: the shim's message leads a line that quotes the whole command."""
    said = stderr.decode("utf8", "replace") if isinstance(stderr, bytes) else stderr or ""
    return bool(returncode) and SHIM_FAILED in said


def run(cmd, *, check=False, **kwargs):
    """subprocess.run, started once more when the shim could not. A stderr the caller did not take is still shown, and left None
    on the result as subprocess.run leaves it, so an error message built from it stays readable."""
    shown = not kwargs.get("capture_output") and "stderr" not in kwargs
    if shown:
        kwargs["stderr"] = subprocess.PIPE
    for attempt in (1, 2):
        done = subprocess.run(cmd, **kwargs)
        if attempt == 2 or not shim_failed(done.returncode, done.stderr):
            break
        time.sleep(RETRY_WAIT_S)
    if shown:
        sys.stderr.write(done.stderr.decode("utf8", "replace") if isinstance(done.stderr, bytes) else done.stderr)
        done.stderr = None
    if check:
        done.check_returncode()
    return done
