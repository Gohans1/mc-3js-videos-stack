import { expect, test } from 'bun:test'
import { flingOf, velocityOf } from './fling.js'

test('a flick goes on as far and as long as it does in Chrome on Android', () => {
  const slow = flingOf(1000)
  const fast = flingOf(-5000)
  expect([slow.distance, slow.duration]).toEqual([expect.closeTo(194, 0), expect.closeTo(0.56, 2)])
  expect([fast.distance, fast.duration]).toEqual([expect.closeTo(-3178, 0), expect.closeTo(1.82, 2)])
  expect(fast.velocityAt(0)).toBeCloseTo(-5000, -2)
  expect(fast.positionAt(fast.duration)).toBe(fast.distance)
  expect(flingOf(30)).toBeNull()
})

const path = (times, placeAt) => times.map(ms => [ms, placeAt(ms / 1000)])

test('the speed is that of the finger as it leaves, and none where it rested', () => {
  const times = [0, 8, 16, 24, 32, 40, 48, 56]
  expect(velocityOf(path(times, t => 700 - 500 * t - 9000 * t * t))).toBeCloseTo(-500 - 2 * 9000 * 0.056, 3)
  expect(velocityOf([...path(times, t => 700 - 2000 * t), [180, 588]])).toBe(0)
})
