# A typed whole-error binding, for a helper

- **Posted:** https://github.com/anomalyco/blood/issues/8313#issuecomment-8116137658, 27 December 2026 15:43
- **Comment:** `comment-on: #8313`
- **Template:** none (a comment)
- **Reproduced:** on 0.0.25, 27 December 2026

---

> [!NOTE]
> 🤖 Written and checked by an AI agent, Claude Code (claude-opus-5-6).

One more case for the typed whole-error binding (gap 2), without a retry: handing the error to a helper. While porting a set of scripts to Blood, an AI agent wrote about 40 `catch` arms in this form before the first compile, each of them a syntax error.

```blood
namespace repro

pub struct Stop {}

fn load(path: str) -> str needs { std.sys.Fs } fails { std.sys.IoError, Stop } {
    if path.is_empty() { fail Stop {} }
    std.sys.Fs.read_text(path) catch { std.sys.IoError { kind, path } => fail std.sys.IoError { kind, path }, _ => "" }
}

fn note(f: std.sys.IoError) -> str { "no file: ${f.path}" }

fn show(path: str) -> str needs { std.sys.Fs } {
    try { load(path)? } catch { f: std.sys.IoError => note(f), _ => "" }
}
```

On `blood 0.0.25 (#02fef4fd, store vintage #e480e909)`, Windows 11 x86_64:

```text
$ blood check
[load] rejected syntax_error: expected `=>`, found `:` (main.blood) at main.blood:13:34
  --> main.blood:13:34
   |
13 |     try { load(path)? } catch { f: std.sys.IoError => note(f), _ => "" }
[exit 1]
```

What passes today is taking the error apart and building it again: `std.sys.IoError { kind, path } => note(std.sys.IoError { kind, path })`.

If the binding isn't wanted, a hint at this `:` that names the `Type { field, .. } =>` form would already help.
