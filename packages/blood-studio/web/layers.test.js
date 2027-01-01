import { expect, test } from 'bun:test'
import { QUAD, QUAD_OVERLAY_BAND_SHIFT, STRIDE } from '../dist/abi.js'
import { liftWords } from '../dist/layers.js'

const none = new Uint8Array(0)

function frameOf(chip, run) {
  const quads = new Uint8Array(STRIDE.quad)
  const data = new DataView(quads.buffer)
  chip.forEach((value, lane) => data.setFloat32(QUAD.rect + lane * 4, value, true))
  data.setUint32(QUAD.flags, 2 << QUAD_OVERLAY_BAND_SHIFT, true)
  return { quads, count: 1, strokes: none, strokeCount: 0, clips: none, clipCount: 0, runs: [run] }
}

const words = { x: 10, y: 100, w: 200, h: 18, bounds: [0, 0, 400, 300], overlay: false, band: 0 }

test('words that nothing covers are drawn after every shape, and covered ones keep their place', () => {
  const beside = frameOf([220, 98, 80, 22], { ...words })
  const over = frameOf([150, 98, 80, 22], { ...words })
  liftWords(beside)
  liftWords(over)
  expect([beside.runs[0].band, over.runs[0].band]).toEqual([2, 0])
})
