# [audio] `decode_wav` refuses a WAV that ends in an odd-length chunk with no pad byte, as Python 3.14 and older write

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `pkg/audio/core/buffer.blood:237-238` at `6ac2b7e6` (read, not run)
- **Existing issues checked:** none about this; searches: `wav`, `RIFF`, `pad byte`, `truncated WAV`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

`package.blood`:

```blood
Package {
    name: "repro"
    version: "0.1.0"
    entry: "repro.main"
    deps: [Dep { name: "audio", source: .Blood, caps: [.Fs] }]
}
```

`main.blood`:

```blood
namespace repro

pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {
    try {
        let wav = audio.encode_wav_pcm16([1i16], 8000, 1)?
        // Three 8-bit samples that end the file: the same bytes as Python writes.
        wav[32] = 1u8
        wav[34] = 8u8
        wav[40] = 3u8
        wav.push(60u8)
        wav[4] = 39u8
        let clip = audio.decode_wav_mono(wav.view_of())?
        std.sys.Stdio.write_out("samples: ${clip.samples.len()}\n")?
    } catch {
        audio.Error { detail } => std.sys.Stdio.write_out("audio.Error: $detail\n")?
        std.sys.IoError { .. } => ()
    }
}
```

**Command**

```sh
blood pkg lock
blood run
```

**Expected vs actual**

- Expected: `samples: 3`. `ffmpeg -i three.wav -f u8 -` reads all three from the Python file below.
- Actual: the missing pad byte counts as missing data.

```text
$ blood pkg lock
pkg: 1 verified dependencies
[exit 0]
$ blood run
audio.Error: truncated WAV chunk
[exit 0]
```

Python 3.12.10 writes such a file:

```python
import wave
w = wave.open("three.wav", "wb")
w.setnchannels(1); w.setsampwidth(1); w.setframerate(8000)
w.writeframes(bytes([128, 200, 60])); w.close()
```

```text
00000000: 5249 4646 2700 0000 5741 5645 666d 7420  RIFF'...WAVEfmt
00000010: 1000 0000 0100 0100 401f 0000 401f 0000  ........@...@...
00000020: 0100 0800 6461 7461 0300 0000 80c8 3c    ....data......<
```

**Why it matters**
RIFF does require the pad byte, so the file is slightly wrong. CPython fixed its side for 3.15 ([gh-117716](https://github.com/python/cpython/issues/117716)), but the 3.13 and 3.14 branches do not have the fix, and files that already exist stay as they are. Every sample is there. Accepting a missing pad byte only at the very end of the file would keep the check for data that is really cut short.

**Workaround**
Add one zero byte to the data, and 1 to the RIFF size, before decoding.

**Kind**

- `std/` or `pkg/` bug

**Related**
None.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
