# [audio] Let `decode_wav` accept a missing pad byte at the very end of a WAV, as Python 3.14 and older write it

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **Not run:** 2 (the Python program and the bytes it wrote; made by hand with Python 3.12.10, then decoded with 0.0.22)
- **On dev:** still there in `pkg/audio/core/buffer.blood:237-238`, and asserted by `pkg/audio/tests/wav_tests.blood:337-341`, at `f5d52e8a` (read, not run)
- **Existing issues checked:** none about this; searches: `wav`, `RIFF`, `pad byte`, `truncated WAV`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
A WAV chunk with an odd length needs a pad byte after it. Python's `wave` module leaves it out in 3.14 and older, and `decode_wav` then refuses the file. The refusal is deliberate: `pkg/audio/tests/wav_tests.blood:337-341` asserts it ("Odd-sized chunk whose pad byte lies outside the declared RIFF end is rejected"), and RIFF does require the byte. I'd like to ask for a change of that rule for the last chunk, because such files exist and every sample is in them.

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
        // Three 8-bit samples that end the file, with no pad byte after them.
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

```text
$ blood pkg lock
pkg: 1 verified dependencies
[exit 0]
$ blood run
audio.Error: truncated WAV chunk
[exit 0]
```

Python 3.12.10 writes such a file, and `decode_wav_mono` gives the same error for it:

```python
import wave
w = wave.open("three.wav", "wb")
w.setnchannels(1); w.setsampwidth(1); w.setframerate(8000)
w.writeframes(bytes([128, 200, 60])); w.close()
```

The file:

```text
00000000: 5249 4646 2700 0000 5741 5645 666d 7420  RIFF'...WAVEfmt
00000010: 1000 0000 0100 0100 401f 0000 401f 0000  ........@...@...
00000020: 0100 0800 6461 7461 0300 0000 80c8 3c    ....data......<
```

`ffmpeg -i three.wav -f u8 -` reads all three samples from it. CPython fixed its side for 3.15 ([gh-117716](https://github.com/python/cpython/issues/117716)), but the 3.13 and 3.14 branches do not have the fix, and files that already exist stay as they are.

**Proposed behavior**
Accept a chunk whose data ends exactly at the declared RIFF end, with only the pad byte missing. The program above would print `samples: 3`. A chunk whose data is cut short would still be refused. The assertion in the test would change with it.

**Alternatives**
Add one zero byte to the data, and 1 to the RIFF size, before decoding.

**Related**
None.

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
