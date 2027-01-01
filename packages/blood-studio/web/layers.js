import { CLIP, NO_CLIP, QUAD, QUAD_CLIP_INDEX, QUAD_KIND, QUAD_OVERLAY, QUAD_OVERLAY_BAND_MASK, QUAD_OVERLAY_BAND_SHIFT, STRIDE, STROKE, STROKE_KIND } from './abi.js'
const SOFTEST_SHADOW_REACH_PX = 72

const meets = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
const within = (a, [x, y, w, h]) => x || y || w || h ? [Math.max(a[0], x), Math.max(a[1], y), Math.min(a[2], x + w), Math.min(a[3], y + h)] : a
const floats = (data, at) => [0, 4, 8, 12].map(lane => data.getFloat32(at + lane, true))

function shapesOf(bytes, count, stride, read) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const shapes = []
  for (let i = 0; i < count; i++) shapes.push(read(data, i * stride))
  return shapes
}

const layered = flags => ({ overlay: !!(flags & QUAD_OVERLAY), band: (flags & QUAD_OVERLAY_BAND_MASK) >>> QUAD_OVERLAY_BAND_SHIFT })

function quad(clipAt, data, at) {
  const flags = data.getUint32(at + QUAD.flags, true)
  const [x, y, w, h] = floats(data, at + QUAD.rect)
  const isSoft = data.getUint32(at + QUAD.kind, true) !== QUAD_KIND.gradient && data.getBigUint64(at + QUAD.shadow, true) !== 0n
  const out = isSoft ? SOFTEST_SHADOW_REACH_PX : 0
  const clip = flags & QUAD_CLIP_INDEX ? clipAt(flags >>> 16) : floats(data, at + QUAD.clip)
  return { ...layered(flags), box: within([x - out, y - out, x + w + out, y + h + out], clip) }
}

function stroke(clipAt, data, at) {
  const [x0, y0, cx, cy] = floats(data, at + STROKE.ctrl)
  const [x1, y1, half] = floats(data, at + STROKE.endW)
  const isArc = data.getUint32(at + STROKE.meta + 12, true) === STROKE_KIND.arc
  const [xs, ys] = isArc ? [[x0 - x1, x0 + x1], [y0 - x1, y0 + x1]] : [[x0, cx, x1], [y0, cy, y1]]
  const box = [Math.min(...xs) - half, Math.min(...ys) - half, Math.max(...xs) + half, Math.max(...ys) + half]
  const slot = data.getUint32(at + STROKE.meta, true)
  return { ...layered(data.getUint32(at + STROKE.meta + 8, true)), box: slot === NO_CLIP ? box : within(box, clipAt(slot)) }
}

export function liftWords(frame) {
  const clips = new DataView(frame.clips.buffer, frame.clips.byteOffset, frame.clips.byteLength)
  const clipAt = slot => slot < frame.clipCount ? floats(clips, slot * STRIDE.clip + CLIP.rect) : [0, 0, 0, 0]
  const shapes = [
    ...shapesOf(frame.quads, frame.count, STRIDE.quad, quad.bind(null, clipAt)),
    ...shapesOf(frame.strokes, frame.strokeCount, STRIDE.stroke, stroke.bind(null, clipAt)),
  ].filter(shape => shape.band > 0)
  for (const overlay of [false, true]) {
    const over = shapes.filter(shape => shape.overlay === overlay)
    if (!over.length) continue
    const runs = frame.runs.filter(run => run.overlay === overlay)
    const isCovered = run => {
      const box = within([run.x, run.y, run.x + run.w, run.y + run.h], run.bounds)
      return over.some(shape => shape.band > run.band && meets(shape.box, box))
    }
    if (runs.some(isCovered)) continue
    const top = Math.max(...over.map(shape => shape.band))
    for (const run of runs) run.band = Math.max(run.band, top)
  }
}
