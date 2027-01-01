const FRICTION = 0.015
const INFLEXION = 0.35
const DECELERATION = Math.log(0.78) / Math.log(0.9)
const CSS_PX_TUNING = 9.80665 * 39.37 * 160 * 0.84
const SLOWEST_PX_S = 50
const FASTEST_PX_S = 8000

const START_TENSION = 0.5
const END_TENSION = 1
const P1 = START_TENSION * INFLEXION
const P2 = 1 - END_TENSION * (1 - INFLEXION)
const SAMPLES = 100

const SPLINE = Array.from({ length: SAMPLES + 1 }, (_, i) => {
  if (i === SAMPLES) return 1
  let low = 0
  let high = 1
  let x = 0.5
  for (let round = 0; round < 40; round++) {
    x = (low + high) / 2
    if (3 * x * (1 - x) * ((1 - x) * P1 + x * P2) + x ** 3 > i / SAMPLES) high = x
    else low = x
  }
  return 3 * x * (1 - x) * ((1 - x) * START_TENSION + x) + x ** 3
})

export function flingOf(velocity) {
  const speed = Math.min(Math.abs(velocity), FASTEST_PX_S)
  if (speed < SLOWEST_PX_S) return null
  const strength = Math.log(INFLEXION * speed / (FRICTION * CSS_PX_TUNING))
  const duration = Math.exp(strength / (DECELERATION - 1))
  const distance = Math.sign(velocity) * FRICTION * CSS_PX_TUNING * Math.exp(DECELERATION / (DECELERATION - 1) * strength)
  const slopeAt = i => (SPLINE[i + 1] - SPLINE[i]) * SAMPLES
  const sampleAt = seconds => Math.min(Math.floor(seconds / duration * SAMPLES), SAMPLES - 1)
  return {
    duration,
    distance,
    positionAt(seconds) {
      if (seconds >= duration) return distance
      const i = sampleAt(seconds)
      return distance * (SPLINE[i] + (seconds / duration * SAMPLES - i) * (SPLINE[i + 1] - SPLINE[i]))
    },
    velocityAt: seconds => seconds >= duration ? 0 : distance * slopeAt(sampleAt(seconds)) / duration,
  }
}

const HORIZON_MS = 100
const STOPPED_MS = 40

export function velocityOf(places) {
  const [end, last] = places.at(-1)
  const near = []
  for (let i = places.length - 1; i >= 0; i--) {
    const [at, y] = places[i]
    if (end - at > HORIZON_MS || (near.length && places[i + 1][0] - at > STOPPED_MS)) break
    near.push([(at - end) / 1000, y - last])
  }
  if (near.length < 2) return 0
  const sum = (a, b) => near.reduce((all, [t, y]) => all + t ** a * y ** b, 0)
  const n = near.length
  const [t1, t2, t3, t4] = [sum(1, 0), sum(2, 0), sum(3, 0), sum(4, 0)]
  const [y0, y1, y2] = [sum(0, 1), sum(1, 1), sum(2, 1)]
  const whole = n * (t2 * t4 - t3 * t3) - t1 * (t1 * t4 - t3 * t2) + t2 * (t1 * t3 - t2 * t2)
  const moved = near[0][1] - near.at(-1)[1]
  const plain = moved / (near[0][0] - near.at(-1)[0] || Infinity)
  if (n < 4 || Math.abs(whole) < 1e-18) return plain
  const speed = (n * (y1 * t4 - t3 * y2) - y0 * (t1 * t4 - t3 * t2) + t2 * (t1 * y2 - y1 * t2)) / whole
  return speed * moved < 0 ? plain : speed
}
