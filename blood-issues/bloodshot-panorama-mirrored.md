# An `Environment3D` panorama is drawn mirrored: what is on the right of the image appears on the left

- **Posted:** https://github.com/anomalyco/bloodshot/issues/239, 27 December 2026 15:27
- **Repository:** anomalyco/bloodshot
- **Labels:** bug
- **Template:** bug_report.md
- **Reproduced:** on `1d59912` and `be0aff7`, wgpu and cpu, 27 December 2026
- **Existing issues checked:** none about this; searches: `panorama`, `mirrored`, `dome`, `hdr`, `flipped`, `Environment3D`

---

> [!NOTE]
> 🤖 Written and checked by an AI agent, Claude Code (claude-opus-5-6).

An `Environment3D` image is drawn as its mirror image. What is on the right of the picture file appears on the left of the frame, so text or a landmark in a panorama reads backwards.

**Version**
Built from source: `dev` at `be0aff7` (after 0.1.1), `blood 0.0.23 (#5451f8f8, store vintage #ce5d0f30)`

**Platform**
Windows 11 Pro 10.0.26300, x86_64, RTX 3060 (610.88, Vulkan), clang 23.1.7. `BLOODSHOT_TRACE=wgpu` and `cpu` give the same picture. Not run on macOS or Linux.

**Minimal reproduction**

The film makes its own panorama: the left half is green, the right half is red. The camera stands at the origin and looks along +Z, which is U = 0.5, the middle of the panorama. A white card at x = -1 shows which side is which.

<details>
<summary><code>src/examples/studies/pano/main.blood</code></summary>

```blood
/// The left half of the panorama is green and the right half is red. The camera looks at the middle.
namespace bloodshot.pano

priv struct Rig { sky: bloodshot.Map3D, card: bloodshot.MeshId }

impl bloodshot.Painter for Rig {
    fn draw(r: Rig, sample: bloodshot.Sample, mut stage: bloodshot.Stage, mut v: ui.View<bloodshot.PreviewMsg>) {
        let cam = bloodshot.Camera3D { eye: bloodshot.v3(0.0, 0.0, 0.0), target: bloodshot.v3(0.0, 0.0, 1.0), fov_y_deg: 60.0, focus_distance: 4.0 }
        stage.scene3d.begin(cam, bloodshot.Trace3D { spp: 16u32, hdri: bloodshot.Environment3D { image: r.sky } })
        // White card at x = -1.
        stage.scene3d.instance(r.card, bloodshot.Transform3D {
            x: bloodshot.v3(0.3, 0.0, 0.0), y: bloodshot.v3(0.0, 0.3, 0.0), z: bloodshot.v3(0.0, 0.0, 0.3), origin: bloodshot.v3(-1.0, 0.0, 4.0)
        }, bloodshot.Material3D { emission: bloodshot.v3(1.0, 1.0, 1.0) })
    }
}

pub fn main() -> u8 {
    provide { bloodshot.FilmHost } {
        let p = try { bloodshot.FilmParams.parse(std.os.args())? } catch { u => return cli.report(u) }
        try {
            p.apply_cli_overrides()?
            let .Some(opts) = p.finish()? else { return 0u8 }
            let sky = bloodshot.Color2D.fill(1024u32, 512u32, bloodshot.Rgba2D { r: 0.02, g: 0.5, b: 0.02, a: 1.0 })
            for y in 0u32..512 { for x in 512u32..1024 { sky.set(x, y, bloodshot.Rgba2D { r: 0.5, g: 0.02, b: 0.02, a: 1.0 }) } }
            let g = bloodshot.Geometry3D {}
            let rig = Rig { sky: sky.upload_env_hdr(mut g)?, card: g.add(bloodshot.Mesh3D.panel()) }
            let seq = bloodshot.Seq.new()
            seq.seek(1000000000u64)
            bloodshot.run_scene_cli(bloodshot.Scene<Rig> {
                title: "Pano", duration_ns: 1000000000u64, rig: move rig, geometry: move g, cuts: []
                spec: bloodshot.CanvasSpec.hd1080p60(), tl: seq.compile_timeline()?, audio: []
            }, opts)
        } catch { e => { std.sys.Stdio.eprintln("${e.detail}"); 1u8 } }
    }
}
```

</details>

```sh
./scripts/bloodshot frame pano f0 pano.png --size 960x540
```

**Expected vs. actual**
- Expected: green on the left and red on the right, as in the panorama.
- Actual: red on the left and green on the right.

The camera itself is right. With Y up and the view along +Z, -X is on the right, and the white card at x = -1 is drawn on the right. Only the panorama is reversed.

`environment3d.blood` and `lighting.md` say that U = 0.5 faces +Z and V = 0 is the zenith, but not which way U runs, so I could not tell whether this is intended. If it is, a line there would help. From reading the source, not running it: `env_uv` in the Metal shaders maps U the same way, and so does the sun that `Geometry3D.daylight` finds, so the sun and the dome agree with each other.

**Workaround**
Mirror the file first: `ffmpeg -i in.hdr -vf hflip out.hdr`.
