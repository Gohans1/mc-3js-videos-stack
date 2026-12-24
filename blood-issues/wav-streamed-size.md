# [audio] Let `decode_wav` read WAV from a pipe, where `ffmpeg` writes the sizes as `0xFFFFFFFF`

- **Labels:** enhancement
- **Template:** feature_request.md
- **Reproduced:** 3 of 3 with `check.blood`, from the text below, 25 December 2026
- **Not run:** 1 (the first bytes of the `ffmpeg` file, made and decoded by hand)
- **On dev:** still there in `pkg/audio/core/buffer.blood:198-201`, and asserted by `pkg/audio/tests/wav_tests.blood:301-308`, at `f5d52e8a` (read, not run)
- **Existing issues checked:** #2068 (channel layout, a different problem); searches: `wav`, `RIFF`, `0xFFFFFFFF`, `decode_wav`

---

> [!NOTE]
> 🤖 Drafted with Claude Code (claude-opus-5-6).

**Version**
`blood 0.0.22 (#bf91a928, store vintage #97d9c993)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64; clang 23.1.7

**Problem**
`ffmpeg -f wav -` writes to a pipe. It can't go back to fill in the two sizes, so both stay `0xFFFFFFFF`, and `decode_wav` refuses the file. The refusal is deliberate: "WAV decode stops at the declared RIFF size and rejects chunks past it" (`pkg/audio/tests/wav_tests.blood:301-308`) asserts it, "including u32::MAX". I'd like to ask for an exception for this one value, because real files have it.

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

```text
$ blood pkg lock
pkg: 1 verified dependencies
[exit 0]
$ blood run
audio.Error: invalid RIFF/WAVE size
[exit 0]
```

The program above sets the sizes by hand. A real file starts the same way. This is `ffmpeg -f lavfi -i sine=duration=0.1:sample_rate=48000 -c:a pcm_s16le -f wav - > piped.wav`, run in Git Bash (PowerShell 5.1 would change the bytes). `ffprobe` reads it as 0.1 seconds, and `decode_wav_mono` gives the same error:

```text
00000000: 5249 4646 ffff ffff 5741 5645 666d 7420  RIFF....WAVEfmt
00000010: 1000 0000 0100 0100 80bb 0000 0077 0100  .............w..
00000020: 0200 1000 4c49 5354 1a00 0000 494e 464f  ....LIST....INFO
00000030: 4953 4654 0e00 0000 4c61 7666 3632 2e31  ISFT....Lavf62.1
00000040: 322e 3130 3300 6461 7461 ffff ffff 0000  2.103.data......
```

The same command with a file name in place of `-` writes the real sizes.

**Proposed behavior**
Read a RIFF or `data` size of `0xFFFFFFFF` as "until the end of the data", which is how `ffprobe` treats it. The program above would print `samples: 4`. Any other size past the end would still be refused, as the test wants.

**Alternatives**
Let `ffmpeg` write to a file, or correct the two sizes before decoding. Both work, but the first needs a temporary file and the second needs a small WAV parser in the program.

**Related**
#2068

Reported by Gohans1, drafted with Claude Code (claude-opus-5-6).
