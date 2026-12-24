"""The fixture's mix: the same bytes every time, with no packages, so a recording depends on the studio alone."""
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
shutil.copyfile(ROOT / "sound/mix_fixture.wav", sys.argv[1])
