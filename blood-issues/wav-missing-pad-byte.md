# [audio] `decode_wav` refuses a WAV that ends in an odd-length chunk with no pad byte, as Python's `wave` writes

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 from a clean folder, 25 December 2026
- **On dev:** still there in `pkg/audio/core/buffer.blood:237-238` at `efa5782b` (read, not run)
- **Existing issues checked:** none about this; searches: `wav`, `RIFF`, `pad byte`, `truncated WAV`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Minimal reproduction**

Python writes three 8-bit samples:

```python
import wave
w = wave.open("three.wav", "wb")
w.setnchannels(1); w.setsampwidth(1); w.setframerate(8000)
w.writeframes(bytes([128, 200, 60])); w.close()
```

`package.blood`:

```blood
Package { name: "repro", version: "0.1.0", entry: "repro.main", deps: [Dep { name: "audio", source: .Blood, caps: [.Fs] }] }
```

`main.blood` (the first test builds the same bytes without Python):

```blood
namespace repro

test "three 8-bit samples, no pad byte" {
    let wav = audio.encode_wav_pcm16([1i16], 8000, 1)?
    // 8-bit samples, and a data chunk of 3 bytes that ends the file, as Python's `wave` writes it
    wav[32] = 1u8
    wav[34] = 8u8
    wav[40] = 3u8
    wav.push(60u8)
    wav[4] = 39u8
    let clip = audio.decode_wav_mono(wav.view_of())?
    assert clip.samples.len() == 3
}

test "the file from Python" {
    provide { std.sys.SystemFs } {
        let wav = std.sys.Fs.read("three.wav")?
        let clip = audio.decode_wav_mono(wav.view_of())?
        assert clip.samples.len() == 3
    }
}

pub fn main() needs { std.sys.Fs, std.sys.Stdio } fails { std.sys.IoError } {
    let wav = std.sys.Fs.read("three.wav")?
    try {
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
blood test
blood run
```

**Expected vs actual**

- Expected: three samples. `ffmpeg -i three.wav -f u8 -` reads them as `80 c8 3c`.
- Actual: `audio.Error: truncated WAV chunk`.

```text
$ blood test
query-v2 test scope=workspace
repro.the file from Python (depth 0, Direct) native
  fail cases=1: blood failure: test repro.the file from Python returned error audio.Error (tag 2), propagated by '?' or 'fail'

  rerun: blood test 'repro.the file from Python' --engine native
repro.three 8-bit samples, no pad byte (depth 0, Direct) native
  fail cases=1: blood failure: test repro.three 8-bit samples, no pad byte returned error audio.Error (tag 1), propagated by '?' or 'fail'

  rerun: blood test 'repro.three 8-bit samples, no pad byte' --engine native
listed=0 picked=2 executed=2 passed=0 failed=2 skipped=0 refused=0
[exit 1]
$ blood run
audio.Error: truncated WAV chunk
[exit 0]
```

The file ends right after the third sample:

```text
00000000: 5249 4646 2700 0000 5741 5645 666d 7420  RIFF'...WAVEfmt 
00000010: 1000 0000 0100 0100 401f 0000 401f 0000  ........@...@...
00000020: 0100 0800 6461 7461 0300 0000 80c8 3c    ....data......<
```

**Why it matters**
RIFF does require the pad byte, so the file is slightly wrong. But every sample is there, and Python's standard library writes such files. It can happen with 8-bit and 24-bit mono sound. Accepting a missing pad byte only at the very end of the file would keep the check for data that is really cut short.

**Workaround**
Add one zero byte to the data, and 1 to the RIFF size, before decoding.

**Kind**

- `std/` or `pkg/` bug

**Related**
None.

Found while porting mc-3js-videos-stack, reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
