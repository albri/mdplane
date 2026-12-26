import { expect, test, vi } from 'vitest'
import { Scene } from '../src/reader/scene.ts'
import type { Stack } from '../src/reader/stack.ts'

// Only what a scene asks of a browser. Its pen counts the shapes it fills and draws nothing.
let shapes = 0
const pen: object = new Proxy(
  {
    fill: () => shapes++,
    getTransform: () => ({ a: 1 }),
    measureText: () => ({ width: 100 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
  },
  { get: (known, name) => Reflect.get(known, name) ?? (() => {}), set: () => true },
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
