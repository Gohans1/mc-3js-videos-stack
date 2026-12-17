"""Repaint the bald grey lion head texture into a tawny coat and write where fur may grow.

python -I tools/lion-skin.py assets/public/models/lion.glb assets/public/textures/lion
"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

glb, out = sys.argv[1:3]
os.makedirs(out, exist_ok=True)
raw = open(glb, "rb").read()
size = struct.unpack("<I", raw[12:16])[0]
doc = json.loads(raw[20 : 20 + size])
bin_ = raw[28 + size :]


def image(material, slot="baseColorTexture"):
    m = next(m for m in doc["materials"] if m["name"] == material)
    v = doc["bufferViews"][doc["images"][doc["textures"][m["pbrMetallicRoughness"][slot]["index"]]["source"]]["bufferView"]]
    return Image.open(io.BytesIO(bin_[v["byteOffset"] : v["byteOffset"] + v["byteLength"]])).convert("RGB")


def region(size, shapes, blur):
    im = Image.new("L", size, 0)
    d = ImageDraw.Draw(im)
    k = size[0] / 800
    for kind, pts in shapes:
        pts = [(x * k, y * k) for x, y in pts]
        d.polygon(pts, fill=255) if kind == "poly" else d.ellipse([*pts[0], *pts[1]], fill=255)
    return np.asarray(im.filter(ImageFilter.GaussianBlur(blur * k)), float) / 255


def ramp(l, stops):
    at = [s[0] for s in stops]
    col = np.array([[int(s[1][i : i + 2], 16) / 255 for i in (1, 3, 5)] for s in stops])
    return np.stack([np.interp(l, at, col[:, c]) for c in range(3)], -1)


head = image("male_lion_head")
px = np.asarray(head, float) / 255
l = px @ [0.3, 0.55, 0.15]
TAWNY = [(0, "#0c0806"), (0.16, "#1d120a"), (0.3, "#5b3d22"), (0.45, "#946638"), (0.58, "#bd8c53"), (0.72, "#d9b27c"), (0.86, "#f0d9b2"), (1, "#fff6e6")]
CREAM = [(0, "#0c0806"), (0.16, "#1c130c"), (0.3, "#5c4632"), (0.45, "#a58a69"), (0.6, "#d6c09c"), (0.75, "#efe1c6"), (1, "#fffaf0")]
whole = [("poly", [(0, 560), (60, 400), (110, 330), (200, 250), (330, 205), (450, 195), (545, 205), (640, 280), (800, 390), (800, 520), (765, 640), (700, 560), (640, 545), (580, 560), (548, 620), (520, 650), (430, 672), (330, 655), (300, 630), (235, 620), (190, 640), (160, 690), (140, 790), (60, 730), (45, 600)])]
pale = region(head.size, [("ellipse", [(300, 545), (410, 660)]), ("ellipse", [(465, 535), (560, 655)]), ("poly", [(330, 620), (540, 620), (500, 672), (360, 672)]), ("poly", [(50, 640), (170, 640), (150, 790), (60, 740)]), ("poly", [(690, 560), (780, 560), (765, 640)]), ("ellipse", [(300, 498), (372, 530)]), ("ellipse", [(455, 470), (515, 502)])], 12)
bare_ears = region(head.size, [("ellipse", [(218, 338), (300, 420)]), ("ellipse", [(462, 278), (550, 355)])], 6)
skin = region(head.size, whole, 3)
nose = region(head.size, [("poly", [(378, 580), (425, 592), (475, 565), (468, 600), (442, 628), (420, 628), (392, 612)])], 1.5)
eyes = region(head.size, [("ellipse", [(311, 470), (360, 513)]), ("ellipse", [(459, 438), (502, 480)])], 2)
pink = np.clip((px[..., 0] - px[..., 1]) * 6 - 0.9, 0, 1)
tawny = ramp(np.clip(l * 1.08, 0, 1), TAWNY)
tawny = tawny * (1 - pale[..., None]) + ramp(np.clip(l * 1.1, 0, 1), CREAM) * pale[..., None]
gold = region(head.size, [("poly", [(330, 230), (470, 215), (470, 420), (400, 470), (330, 440)])], 30)[..., None]
tawny *= 1 - gold * (1 - np.array([0.98, 0.9, 0.76]))
keep = skin * (1 - nose) * (1 - 0.6 * bare_ears)
done = px * (1 - keep[..., None]) + tawny * keep[..., None]
nosed = ramp(np.clip(l * 0.95, 0, 1), [(0, "#070404"), (0.3, "#2e1a16"), (0.6, "#7c4a3f"), (1, "#c98c78")])
done = done * (1 - nose[..., None] * 0.85) + nosed * nose[..., None] * 0.85
Image.fromarray((done * 255).clip(0, 255).astype("uint8")).save(f"{out}/head.jpg", quality=94)

lips = np.clip((0.13 - l) * 18, 0, 1) * region(head.size, [("poly", [(130, 560), (330, 600), (330, 800), (120, 800)]), ("poly", [(530, 540), (800, 530), (800, 660), (560, 660)])], 4)
grow = keep * (1 - pink * (1 - region(head.size, [("poly", [(0, 560), (330, 200), (800, 390), (780, 540), (600, 530), (430, 560), (330, 600), (200, 600)])], 4)))
grow *= (1 - np.clip(lips, 0, 1)) * (1 - eyes)
Image.fromarray((grow * 255).clip(0, 255).astype("uint8")).save(f"{out}/head-fur.png")

body = np.asarray(image("male_lion_body"), float) / 255
bl = body @ [0.3, 0.55, 0.15]
warm = ramp(np.clip(bl, 0, 1), [(0, "#0e0a07"), (0.2, "#2e1d10"), (0.45, "#98693a"), (0.62, "#c08f57"), (0.78, "#dcb683"), (1, "#f7e6c8")])
dark = np.clip((bl - 0.18) * 8, 0, 1)[..., None]
Image.fromarray(((body * 0.35 + warm * 0.65) * 255 * (0.25 + 0.75 * dark) + 0).clip(0, 255).astype("uint8")).save(f"{out}/body.jpg", quality=94)
