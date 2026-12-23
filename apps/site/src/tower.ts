// A tower of flat blocks, one on another, that falls when one is pulled out from under the rest. It
// isn't drawn falling: every block is a solid thing with weight, pushed up by whatever its corners
// press into, so it slides, tips over and comes to rest as a real one would.
import { place, UNIT } from './iso.ts'

type Vec = [x: number, y: number, z: number]
// Where the middle of a block is, and which way its own x, y and z point.
export type Pose = { at: Vec; axes: [Vec, Vec, Vec] }
type Body = Pose & { speed: Vec; spin: Vec; push: Vec; turn: Vec }

const WIDE = 4
const HIGH = 0.9
const HALF: Vec = [WIDE / 2, WIDE / 2, HIGH / 2]

// Pushes are springs, as stiff as they can be for a step this short. Every block weighs 1.
const RATE = 60
const STEPS = 8
const STEP = 1 / (RATE * STEPS)
const GRAVITY = 26
const STIFF = 2600
const DAMP = 26
const GRIP = 0.4

// How far the block is pulled, along x, and how long that takes.
const FAR = 5.6
const PULL = 0.62
// By then everything has come to rest.
export const FRAMES = 150

const plus = (a: Vec, b: Vec, times = 1): Vec => [
  a[0] + b[0] * times,
  a[1] + b[1] * times,
  a[2] + b[2] * times,
]
const times = (a: Vec, by: number): Vec => [a[0] * by, a[1] * by, a[2] * by]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
// Not Math.hypot, whose last digit is up to the browser: the blocks would land differently in each.
const size = (a: Vec) => Math.sqrt(dot(a, a))
// Into a block's own directions, and out of them.
const into = ({ axes }: Pose, a: Vec): Vec => [dot(axes[0], a), dot(axes[1], a), dot(axes[2], a)]
const out = ({ axes }: Pose, [x, y, z]: Vec): Vec =>
  plus(plus(times(axes[0], x), axes[1], y), axes[2], z)

// How hard a block is to turn about each of its own directions.
const INERTIA: Vec = [
  (HALF[1] ** 2 + HALF[2] ** 2) / 3,
  (HALF[2] ** 2 + HALF[0] ** 2) / 3,
  (HALF[0] ** 2 + HALF[1] ** 2) / 3,
]
// Just inside the edges, so that blocks standing exactly on one another do press on each other.
const CORNERS = [-1, 1].flatMap((x) =>
  [-1, 1].flatMap((y) =>
    [-1, 1].map((z): Vec => [x * HALF[0] * 0.97, y * HALF[1] * 0.97, z * HALF[2]]),
  ),
)

// Pushes a block out of what it's in by `depth`, along `way`, and rubs against it.
function press(a: Body, b: Body | null, point: Vec, way: Vec, depth: number): void {
  const moving = ({ at, speed, spin }: Body) => plus(speed, cross(spin, plus(point, at, -1)))
  const past = b ? plus(moving(a), moving(b), -1) : moving(a)
  const apart = dot(past, way)
  const force = Math.max(0, STIFF * depth - DAMP * apart)
  const along = plus(past, way, -apart)
  const rub = Math.min((GRIP * force) / (size(along) || 1), DAMP)
  const total = plus(times(way, force), along, -rub)
  for (const [body, sign] of [[a, 1] as const, ...(b ? [[b, -1] as const] : [])]) {
    body.push = plus(body.push, total, sign)
    body.turn = plus(body.turn, cross(plus(point, body.at, -1), total), sign)
  }
}

function collide(a: Body, b: Body): void {
  for (const corner of CORNERS) {
    const point = plus(a.at, out(a, corner))
    const inside = into(b, plus(point, b.at, -1))
    const depths = inside.map((n, i) => (HALF[i] ?? 0) - Math.abs(n))
    const depth = Math.min(...depths)
    if (depth <= 0) continue
    const nearest = depths.indexOf(depth)
    const way = b.axes[nearest] ?? b.axes[2]
    press(a, b, point, times(way, Math.sign(inside[nearest] ?? 1)), depth)
  }
}

function move(body: Body): void {
  body.speed = plus(body.speed, body.push, STEP)
  const [turn, spin] = [into(body, body.turn), into(body, body.spin)]
  const wobble = cross(spin, [spin[0] * INERTIA[0], spin[1] * INERTIA[1], spin[2] * INERTIA[2]])
  body.spin = plus(
    body.spin,
    out(body, [
      (turn[0] - wobble[0]) / INERTIA[0],
      (turn[1] - wobble[1]) / INERTIA[1],
      (turn[2] - wobble[2]) / INERTIA[2],
    ]),
    STEP,
  )
  // Turned a little, then squared up again.
  const turned = (axis: Vec) => plus(axis, cross(body.spin, axis), STEP)
  const [x, y] = [turned(body.axes[0]), turned(body.axes[1])]
  const across = times(x, 1 / size(x))
  const upright = plus(y, across, -dot(y, across))
  const down = times(upright, 1 / size(upright))
  body.axes = [across, down, cross(across, down)]
}

export class Tower {
  private readonly pulled: number
  private readonly bodies: Body[]
  // Every pose so far, so that it can go back up the way it fell.
  private readonly frames: Pose[][] = []

  // The blocks are numbered from the bottom.
  constructor(blocks: number, pulled: number) {
    this.pulled = pulled
    this.bodies = Array.from({ length: blocks }, (_, i) => ({
      // Nobody stacks them quite straight.
      at: [
        WIDE / 2 + (((i * 3) % 5) - 2) * 0.03,
        WIDE / 2 + (((i * 2) % 5) - 2) * 0.03,
        (i + 0.5) * HIGH,
      ],
      axes: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
      speed: [0, 0, 0],
      spin: [0, 0, 0],
      push: [0, 0, 0],
      turn: [0, 0, 0],
    }))
    this.keep()
  }

  // Where each block is, that many sixtieths of a second after the pull.
  at(frame: number): Pose[] {
    while (this.frames.length <= frame) {
      for (let i = 0; i < STEPS; i++) {
        this.step(((this.frames.length - 1) * STEPS + i) * STEP)
      }
      this.keep()
    }
    return this.frames[frame] ?? []
  }

  private keep(): void {
    this.frames.push(this.bodies.map(({ at, axes }) => ({ at, axes })))
  }

  private step(time: number): void {
    // What's under the block that's pulled stays put, and the block itself is held.
    const loose = this.bodies.slice(this.pulled + 1)
    const pulled = this.bodies[this.pulled]
    if (pulled) {
      const k = Math.min(1, time / PULL)
      pulled.speed = [((6 * FAR) / PULL) * k * (1 - k), 0, 0]
      pulled.at = plus(pulled.at, pulled.speed, STEP)
    }
    for (const body of loose)
      [body.push, body.turn] = [
        [0, 0, -GRAVITY],
        [0, 0, 0],
      ]
    for (const a of loose) {
      for (const corner of CORNERS) {
        const point = plus(a.at, out(a, corner))
        if (point[2] < 0) press(a, null, point, [0, 0, 1], -point[2])
      }
      for (const b of this.bodies) {
        if (a === b) continue
        collide(a, b)
        if (!loose.includes(b)) collide(b, a)
      }
    }
    for (const body of loose) {
      move(body)
      body.at = plus(body.at, body.speed, STEP)
    }
  }
}

// ---------- drawing ----------

// Which way someone looking at the drawing is.
const VIEWER: Vec = [-1, 1, 1]
// Drawn a little thinner than they are, so there's a line between one and the next.
const DRAWN: Vec = [HALF[0], HALF[1], HALF[2] - 0.05]

const flat = (a: Vec): string => place(a).join(' ')

export type Side = {
  name: 'left' | 'front' | 'top' | null
  d: string
  // How much of the shade is in its colour, as a percentage.
  shade: number
  // Lays text on it.
  text: string
}

// The sides of a block that can be seen, and how the light falls on each: as on every other block here
// while it's square to them.
export function sidesOf(pose: Pose): Side[] {
  const sides: Side[] = []
  for (const [i, axis] of pose.axes.entries()) {
    for (const sign of [-1, 1]) {
      const way = times(axis, sign)
      if (dot(way, VIEWER) <= 0) continue
      const middle = plus(pose.at, way, DRAWN[i])
      const [j, k] = [(i + 1) % 3, (i + 2) % 3]
      const [u, v] = [
        times(pose.axes[j] ?? axis, DRAWN[j] ?? 0),
        times(pose.axes[k] ?? axis, DRAWN[k] ?? 0),
      ]
      const corners = [
        plus(plus(middle, u, -1), v, -1),
        plus(plus(middle, u), v, -1),
        plus(plus(middle, u), v),
        plus(plus(middle, u, -1), v),
      ]
      const [x, y, z] = way
      const shade = x * x * (x < 0 ? 36 : 8) + y * y * (y > 0 ? 16 : 30) + z * z * (z > 0 ? 0 : 55)
      const name =
        i === 0 && sign < 0
          ? 'left'
          : i === 1 && sign > 0
            ? 'front'
            : i === 2 && sign > 0
              ? 'top'
              : null
      // Along the side, and down it. On top it runs along the edge that nothing falls across.
      const along = i === 1 ? pose.axes[0] : pose.axes[1]
      const down = times(pose.axes[i === 2 ? 0 : 2], -1)
      const start = plus(plus(middle, along, 0.32 - HALF[0]), down, i === 2 ? -0.4 : 0.18)
      const text = `matrix(${[place(along), place(down)]
        .flat()
        .map((n) => (n / UNIT).toFixed(4))
        .join(' ')} ${flat(start)})`
      sides.push({ name, d: `M${corners.map(flat).join('L')}Z`, shade: Math.round(shade), text })
    }
  }
  return sides
}

// Whether `b` is in front of `a`: which side of the gap between them it's on.
function covers(a: Pose, b: Pose): boolean {
  const gap = plus(b.at, a.at, -1)
  let [widest, front] = [-Infinity, false]
  for (const way of [...a.axes, ...b.axes]) {
    const reach = [a, b].flatMap(({ axes }) =>
      axes.map((axis, i) => Math.abs(dot(axis, way)) * (HALF[i] ?? 0)),
    )
    const between = dot(gap, way)
    const apart = Math.abs(between) - reach.reduce((sum, n) => sum + n, 0)
    if (apart > widest + 1e-6) [widest, front] = [apart, between * dot(way, VIEWER) > 0]
  }
  return front
}

// Which to draw first, from the back to the front.
export function backToFront(poses: Pose[]): number[] {
  const left = [...poses.entries()]
  const order: number[] = []
  while (left.length > 0) {
    const back = left.findIndex(([i, a]) => left.every(([j, b]) => i === j || covers(a, b)))
    for (const [i] of left.splice(Math.max(0, back), 1)) order.push(i)
  }
  return order
}
