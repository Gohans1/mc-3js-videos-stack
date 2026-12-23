"""Where the sound commands start ffmpeg, ffprobe and rubberband. Short of memory, Windows can fail to create the process behind a
scoop shim: the shim says so and exits, and the same start a moment later works."""
import subprocess
import sys
import time

SHIM_FAILED = "Shim: Could not create process"


def run(cmd, *, check=False, **kwargs):
    """subprocess.run, started once more when the shim could not. A stderr the caller did not take is still shown, and left None
    on the result as subprocess.run leaves it, so an error message built from it stays readable."""
    shown = not kwargs.get("capture_output") and "stderr" not in kwargs
    if shown:
        kwargs["stderr"] = subprocess.PIPE
    for attempt in (1, 2):
        done = subprocess.run(cmd, **kwargs)
        said = done.stderr or ""
        if isinstance(said, bytes):
            said = said.decode("utf8", "replace")
        if attempt == 2 or not done.returncode or SHIM_FAILED not in said:
            break
        time.sleep(1)
    if shown:
        sys.stderr.write(said)
        done.stderr = None
    if check:
        done.check_returncode()
    return done
