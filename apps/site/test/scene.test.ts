import { expect, test, vi } from 'vitest'
import { Scene } from '../src/reader/scene.ts'
import type { Stack } from '../src/reader/stack.ts'

// Only what a scene asks of a browser. Its pen counts the shapes it fills, keeps the names it writes
// with how strong each one is, and draws nothing.
let shapes = 0
let names: Array<[string, number]> = []
let ink = ''
const pen: object = new Proxy(
  {
    fill: () => shapes++,
    fillText: (text: string) => text && names.push([text, parseFloat(ink.split('/')[1] ?? '')]),
    getTransform: () => ({ a: 1 }),
    measureText: () => ({ width: 100 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  },
  {
    get: (known, name) => Reflect.get(known, name) ?? (() => {}),
    set: (_, name, value) => {
      if (name === 'fillStyle') ink = String(value)
      return true
    },
  },
)
const canvas = { style: {}, isConnected: true, getContext: () => pen }
let next: FrameRequestCallback | null = null
vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: () => ({ matches: false }) })
vi.stubGlobal('document', { hidden: false, fonts: { ready: new Promise(() => {}) } })
vi.stubGlobal('getComputedStyle', () => ({ color: 'rgb(1, 2, 3)', getPropertyValue: () => '' }))
vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => (next = run) && 1)
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
  },
)

const stack = (seq: number, status: Stack['status']): Stack => ({
  seq,
  status,
  path: 'work.md',
  blocks: [false, false],
  done: status === 'done' ? 2 : 1,
  needs: [],
})

// How many shapes a frame takes once everything has come to rest, with one task in hand.
function shapesAtRest(finished: number, frame: number): number {
  const scene = new Scene(canvas as unknown as HTMLCanvasElement, () => {})
  const stacks = Array.from({ length: finished }, (_, i) => stack(i + 1, 'done'))
  stacks.push(stack(finished + 1, 'claimed'))
  const workers = [{ name: 'Ada', colour: 0, task: finished + 1, doing: 'working' as const }]
  scene.resize(1200, 800, { top: 0, right: 0, bottom: 0, left: 0 })
  scene.show({ stacks, workers, current: null, shown: null })
  let now = performance.now()
  for (const end = now + 6000; now < end; now += frame) next?.(now)
  let most = 0
  for (let i = 0; i < 20; i++) {
    shapes = 0
    next?.((now += frame))
    most = Math.max(most, shapes)
  }
  return most
}

test.each([16, 100])('finished tasks cost nothing at rest, with %i ms to a frame', (frame) => {
  const drawn = shapesAtRest(300, frame)
  // The task in hand and the agent on it still move, and a few stand near enough to be behind them.
  expect(drawn).toBeGreaterThan(5)
  expect(drawn).toBeLessThan(300)
})

// What the camera sees, in the picture's own units and not in pixels.
class Watched extends Scene {
  apart(one: number, other: number): number {
    const [a, b] = [this.topOf(one), this.topOf(other)]
    return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) / this.camera.scale : NaN
  }
  get inSight(): number[] {
    const spots = Array.from({ length: 60 }, (_, i) => this.topOf(i + 1))
    return spots.flatMap((spot, i) => (spot && this.find([spot[0], spot[1] + 4]) ? [i + 1] : []))
  }
}

test('one kind of task stands closer together than among the rest, and goes back', () => {
  const scene = new Watched(canvas as unknown as HTMLCanvasElement, () => {})
  const stacks = Array.from({ length: 60 }, (_, i) => ({
    ...stack(i + 1, i % 20 === 0 ? 'claimed' : 'done'),
    path: `file-${Math.floor(i / 6)}.md`,
  }))
  const picture = { stacks, workers: [], current: null, shown: null }
  scene.resize(1200, 800, { top: 0, right: 0, bottom: 0, left: 0 })
  let now = performance.now()
  const rest = () => {
    for (const end = now + 6000; now < end; now += 50) next?.(now)
  }
  scene.show(picture)
  rest()
  const before = scene.apart(1, 41)
  scene.show({ ...picture, only: 'claimed' })
  rest()
  expect(scene.apart(1, 41)).toBeLessThan(before * 0.7)
  expect(scene.inSight).toEqual(expect.arrayContaining([1, 21, 41]))
  scene.show(picture)
  rest()
  expect(scene.apart(1, 41)).toBeCloseTo(before, 3)
})

const which = (frame: typeof names) =>
  frame
    .map(([name]) => name)
    .toSorted()
    .join(' ')
const strength = (frame: typeof names) => Math.max(0, ...frame.map(([, one]) => one))

test('names go before the ones that replace them come, even when it changes its mind', () => {
  const scene = new Scene(canvas as unknown as HTMLCanvasElement, () => {})
  const stacks = [stack(1, 'claimed'), stack(2, 'done'), stack(3, 'done')].map((one) => ({
    ...one,
    path: `file-${one.seq}.md`,
  }))
  const picture = { stacks, workers: [], current: null, shown: null }
  scene.resize(1200, 800, { top: 0, right: 0, bottom: 0, left: 0 })
  let now = performance.now()
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  // The names in each of the next frames, and how strong they are.
  const frames = (many: number) =>
    Array.from({ length: many }, () => {
      names = []
      next?.((now += 20))
      return names
    })
  const all = 'file-1.md file-2.md file-3.md'
  scene.show(picture)
  const rest = frames(300).at(-1) ?? []
  expect(which(rest)).toBe(all)

  scene.show({ ...picture, only: 'claimed' })
  const going = frames(50)
  const last = going.findLastIndex((frame) => which(frame) === all)
  expect(last).toBeLessThan(8)
  expect(
    going
      .slice(last + 1)
      .map(which)
      .filter((one) => one && one !== 'file-1.md'),
  ).toEqual([])
  expect(which(going.at(-1) ?? [])).toBe('file-1.md')

  // Pressed again at any moment, they go from as strong as they were.
  for (let wait = 1; wait < 12; wait++) {
    scene.show(picture)
    frames(100)
    scene.show({ ...picture, only: 'done' })
    const before = strength(frames(wait).at(-1) ?? [])
    scene.show({ ...picture, only: 'claimed' })
    expect(strength(frames(1)[0] ?? [])).toBeLessThanOrEqual(before)
  }
  clock.mockRestore()
})
