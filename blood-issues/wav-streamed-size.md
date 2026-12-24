# [audio] `decode_wav` refuses WAV that was written to a pipe, such as `ffmpeg -f wav -`

- **Labels:** bug, compiler
- **Template:** compiler_bug.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **On dev:** still there in `pkg/audio/core/buffer.blood:198-201` at `6ac2b7e6` (read, not run)
- **Existing issues checked:** #2068 (channel layout, a different problem); searches: `wav`, `RIFF`, `0xFFFFFFFF`, `decode_wav`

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
        let wav = audio.encode_wav_mono_i16([0.0, 0.5, -0.5, 0.25], 48000)?
        // A program that writes to a pipe can't go back, so it leaves both sizes at 0xFFFFFFFF.
        for i in [4u64, 5, 6, 7, 40, 41, 42, 43] { wav[i] = 255u8 }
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

- Expected: `samples: 4`. A size of `0xFFFFFFFF` means "until the end of the data".
- Actual: the size is taken literally.

```text
$ blood pkg lock
pkg: 1 verified dependencies
[exit 0]
$ blood run
audio.Error: invalid RIFF/WAVE size
[exit 0]
```

A real file has the same bytes. This is the start of `ffmpeg -f lavfi -i sine=duration=0.1:sample_rate=48000 -c:a pcm_s16le -f wav - > piped.wav`, run in Git Bash (PowerShell 5.1 would change the bytes). `ffprobe` reads it as 0.1 seconds, and `decode_wav_mono` gives the same error:

```text
00000000: 5249 4646 ffff ffff 5741 5645 666d 7420  RIFF....WAVEfmt
00000010: 1000 0000 0100 0100 80bb 0000 0077 0100  .............w..
00000020: 0200 1000 4c49 5354 1a00 0000 494e 464f  ....LIST....INFO
00000030: 4953 4654 0e00 0000 4c61 7666 3632 2e31  ISFT....Lavf62.1
00000040: 322e 3130 3300 6461 7461 ffff ffff 0000  2.103.data......
```

**Why it matters**
Decoding through an `ffmpeg` pipe is a common way to load MP3, AAC or the sound of a video. `ffmpeg` can't fill in the sizes there, so that output always looks like this.

**Workaround**
Let `ffmpeg` write to a file, or correct the two sizes before decoding.

**Kind**

- `std/` or `pkg/` bug

**Related**
#2068

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
