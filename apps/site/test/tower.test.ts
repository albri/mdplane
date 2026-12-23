import { describe, expect, test } from 'vitest'
import { backToFront, FRAMES, type Pose, sidesOf, Tower } from '../src/tower.ts'

const PULLED = 2
const tower = new Tower(9, PULLED)
const [standing, fallen] = [tower.at(0), tower.at(FRAMES)]

// The corners of what can be seen of a block, on the drawing.
const drawn = (pose: Pose) =>
  sidesOf(pose).flatMap(({ d }) =>
    [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)] as const),
  )
const moved = (a: Pose[], b: Pose[]) =>
  a.map(({ at }, i) => Math.hypot(...at.map((n, axis) => n - (b[i]?.at[axis] ?? NaN))))

describe('the tower', () => {
  test('keeps what was under the block, and drops everything that was on it', () => {
    const distances = moved(standing, fallen)
    expect(distances.slice(0, PULLED)).toEqual([0, 0])
    for (const distance of distances.slice(PULLED + 1)) expect(distance).toBeGreaterThan(1)
    const heights = fallen.map(({ at }, i) => at[2] - (standing[i]?.at[2] ?? 0))
    for (const height of heights.slice(PULLED + 1)) expect(height).toBeLessThan(-0.3)
  })

  test('comes to rest, on the ground and not in it', () => {
    // In sixtieths of a second, on a grid of 40 pixels: under a fifth of a pixel a frame.
    expect(Math.max(...moved(fallen, tower.at(FRAMES - 1)))).toBeLessThan(0.005)
    for (const { at, axes } of fallen) {
      const reach =
        Math.abs(axes[0][2]) * 2 + Math.abs(axes[1][2]) * 2 + Math.abs(axes[2][2]) * 0.45
      expect(at[2] - reach).toBeGreaterThan(-0.06)
    }
  })

  test('falls the same way every time, inside its picture', () => {
    expect(new Tower(9, PULLED).at(FRAMES)).toEqual(fallen)
    // The viewBox in index.html.
    for (let frame = 0; frame <= FRAMES; frame++) {
      for (const [x, y] of tower.at(frame).flatMap(drawn)) {
        expect(x).toBeGreaterThan(-240)
        expect(x).toBeLessThan(480)
        expect(y).toBeGreaterThan(-410)
        expect(y).toBeLessThan(190)
      }
    }
  })

  test('is drawn from the bottom up while it stands', () => {
    expect(backToFront(standing)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
    expect(standing.map((pose) => sidesOf(pose).map(({ name }) => name))).toEqual(
      standing.map(() => ['left', 'front', 'top']),
    )
  })
})
