/** Paints what `blood/lib/ink/draw.blood` lists. */
export function paint(g, items) {
  for (const entry of items) {
    const [[kind, item]] = Object.entries(entry)
    g.save()
    g.globalAlpha = item.alpha
    PAINT[kind](g, item)
    g.restore()
  }
}

function finish(g, { fill, stroke, width }) {
  if (fill) {
    g.fillStyle = fill
    g.fill()
  }
  if (!stroke) return
  g.strokeStyle = stroke
  g.lineWidth = width
  g.stroke()
}

const PAINT = {
  Line(g, item) {
    g.lineJoin = g.lineCap = 'round'
    g.setLineDash(item.dash)
    g.beginPath()
    for (let i = 0; i < item.at.length; i += 2) g.lineTo(item.at[i], item.at[i + 1])
    if (item.closed) g.closePath()
    finish(g, item)
  },
  Dot(g, item) {
    g.beginPath()
    g.arc(item.x, item.y, item.r, 0, Math.PI * 2)
    finish(g, item)
  },
  Block(g, { x, y, w, h, fill }) {
    g.fillStyle = fill
    g.fillRect(x, y, w, h)
  },
  Words(g, { x, y, size, text, fill }) {
    g.font = `${size}px system-ui,sans-serif`
    g.textBaseline = 'middle'
    g.fillStyle = fill
    g.fillText(text, x, y)
  },
}
