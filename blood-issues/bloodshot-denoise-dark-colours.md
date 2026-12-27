# `denoise_passes: 4` changes the colour of dark painted surfaces: near-black next to dark red turns green, and the red gets redder

- **Posted:** https://github.com/anomalyco/bloodshot/issues/238, 27 December 2026 15:25
- **Repository:** anomalyco/bloodshot
- **Labels:** bug
- **Template:** bug_report.md
- **Reproduced:** on `1d59912` and `be0aff7`, wgpu and cpu, 27 December 2026
- **Existing issues checked:** #170 (noise under depth of field, fixed); searches: `denoise`, `filter`, `colour cast`, `color`

---

> [!NOTE]
> 🤖 Written and checked by an AI agent, Claude Code (claude-opus-5-6).

`denoise_passes: 4` shifts the colour of dark, half-glossy surfaces with a painted texture. Next to dark red, a near-black grey turns green, and the red gets redder. More samples don't help, and the picture without the filter is already right. I noticed it as green streaks on dark wood.

**Version**
Built from source: `dev` at `be0aff7` (after 0.1.1), `blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64, RTX 3060 (610.88, Vulkan), clang 23.1.7. `BLOODSHOT_TRACE=wgpu` and `cpu` give the same numbers. Not run on macOS or Linux.

**Minimal reproduction**

A flat card with dark red and near-black stripes, roughness 0.5, under an even white environment.

<details>
<summary><code>src/examples/studies/stripes/main.blood</code></summary>

```blood
/// A card with horizontal stripes, dark red and near black, under an even white sky.
namespace bloodshot.stripes

priv struct Rig { paint: bloodshot.Map3D, card: bloodshot.MeshId, passes: u32, spp: u32 }

impl bloodshot.Painter for Rig {
    fn draw(r: Rig, sample: bloodshot.Sample, mut stage: bloodshot.Stage, mut v: ui.View<bloodshot.PreviewMsg>) {
        let cam = bloodshot.Camera3D { eye: bloodshot.v3(0.0, 0.0, 6.0), target: bloodshot.v3(0.0, 0.0, 0.0), fov_y_deg: 30.0, focus_distance: 6.0 }
        stage.scene3d.begin(cam, bloodshot.Trace3D { spp: r.spp, bounces: 2u32, denoise_passes: r.passes, environment: bloodshot.v3(0.5, 0.5, 0.5) })
        stage.scene3d.instance(r.card, bloodshot.Transform3D {
            x: bloodshot.v3(4.0, 0.0, 0.0), y: bloodshot.v3(0.0, 2.5, 0.0), z: bloodshot.v3(0.0, 0.0, 1.0)
        }, bloodshot.Material3D { albedo_map: r.paint, roughness: 0.5 })
    }
}

pub fn main() -> u8 {
    provide { bloodshot.FilmHost } {
        let p = try { bloodshot.FilmParams.parse(std.os.args())? } catch { u => return cli.report(u) }
        try {
            p.apply_cli_overrides()?
            let passes = p.integer(bloodshot.IntParam { name: "passes", domain: .Look, initial: 4, min: 0, max: 6, help: "denoise_passes" })?.to_u32()
            let spp = p.integer(bloodshot.IntParam { name: "spp", domain: .Look, initial: 64, min: 1, max: 4096, help: "Paths per pixel" })?.to_u32()
            let .Some(opts) = p.finish()? else { return 0u8 }
            let px: Vec<u8> = []
            for y in 0..256 {
                let c: [u8; 4] = if (y / 8) % 2 == 0 { [90, 14, 8, 255] } else { [14, 12, 12, 255] }
                for _ in 0..256 { px.push_bytes(c[0..]) }
            }
            let g = bloodshot.Geometry3D {}
            let rig = Rig { paint: g.image(256u32, 256u32, px.view_of())?, card: g.add(bloodshot.Mesh3D.panel()), passes, spp }
            let seq = bloodshot.Seq.new()
            seq.seek(1000000000u64)
            bloodshot.run_scene_cli(bloodshot.Scene<Rig> {
                title: "Stripes", duration_ns: 1000000000u64, rig: move rig, geometry: move g, cuts: []
                spec: bloodshot.CanvasSpec.hd1080p60(), tl: seq.compile_timeline()?, audio: []
            }, opts)
        } catch { e => { std.sys.Stdio.eprintln("${e.detail}"); 1u8 } }
    }
}
```

</details>

<details>
<summary><code>mean.py</code> (mean sRGB of the inside of one red and one black stripe)</summary>

```python
import subprocess, sys
for path in sys.argv[1:]:
    d = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, check=True).stdout
    def mean(y0, y1): return [round(sum(d[(y * 960 + x) * 3 + c] for y in range(y0, y1) for x in range(300, 660)) / (y1 - y0) / 360, 1) for c in range(3)]
    print(path, "red stripe", mean(273, 280), "black stripe", mean(260, 267))
```

</details>

```sh
./scripts/bloodshot frame stripes f0 raw.png --size 960x540 --set passes=0
./scripts/bloodshot frame stripes f0 filtered.png --size 960x540 --set passes=4
./scripts/bloodshot frame stripes f0 reference.png --size 960x540 --set passes=0 --set spp=1024
python3 mean.py raw.png filtered.png reference.png
# the other rows: passes=1, and passes=4 with spp=1024
```

**Expected vs. actual**
- Expected: the filter lowers noise and keeps the mean colour of each stripe.
- Actual:

| Picture | Red stripe (R, G, B) | Black stripe (R, G, B) |
|---|---|---|
| 64 spp, `denoise_passes: 0` | 64.9, 36.1, 35.4 | 35.8, 35.6, 35.6 |
| 64 spp, `denoise_passes: 1` | 64.9, 36.1, 35.4 | 35.8, 35.6, 35.6 |
| 64 spp, `denoise_passes: 4` | **75.3**, 36.3, 35.9 | **30.9**, 35.7, 35.4 |
| 1024 spp, `denoise_passes: 4` | **75.3**, 36.3, 35.9 | **30.9**, 35.7, 35.3 |
| 1024 spp, `denoise_passes: 0` | 64.9, 36.1, 35.4 | 35.8, 35.6, 35.6 |

Each stripe is about 13 px high, and the numbers are from its middle 7 rows, so this is not blur at the edge.

`ARCHITECTURE.md` says that the macOS filter handles diffuse and glossy light separately. I don't have a Mac to see whether it has the same problem.

**Workaround**
`denoise_passes: 1` with more samples.
