import { describe, expect, test } from 'vitest'
import { Model } from '../src/model.ts'
import { workersOf } from '../src/reader/overview.ts'
import { type Place, Places } from '../src/reader/places.ts'
import { route } from '../src/reader/scene.ts'
import { blocksOf, stackOf } from '../src/reader/stack.ts'
import { CLAUDE, CODEX, entries, LEAD, START } from './entries.ts'

type Rows = Parameters<typeof entries>[0]

const minute = (n: number) => START + n * 60_000
const apart = ([a, b]: Place, [c, d]: Place) => Math.max(Math.abs(a - c), Math.abs(b - d))

function blocks(...rows: Rows): string[] {
  const model = new Model(entries(rows))
  const task = model.task(1)
  if (!task) throw new Error('There is no task')
  return blocksOf(stackOf(task, model))
}

describe('where tasks stand', () => {
  // Three files whose tasks arrive mixed together, as they do when agents plan side by side.
  const arrivals = Array.from({ length: 60 }, (_, i) => ({ seq: i + 1, path: `${(i * 7) % 3}.md` }))

  test('no two share a place, and files never touch', () => {
    const places = new Places(1.5)
    for (const { seq, path } of arrivals) places.add(seq, path)
    for (const one of arrivals) {
      for (const other of arrivals) {
        if (one.seq >= other.seq) continue
        const [a, b] = [places.of.get(one.seq), places.of.get(other.seq)]
        if (!a || !b) throw new Error('A task has no place')
        expect(apart(a, b)).toBeGreaterThan(one.path === other.path ? 0 : 1)
      }
    }
  })

  test('nothing moves when more arrives', () => {
    const [before, after] = [new Places(1.5), new Places(1.5)]
    for (const { seq, path } of arrivals.slice(0, 20)) before.add(seq, path)
    for (const { seq, path } of arrivals) after.add(seq, path)
    for (const [seq, place] of before.of) expect(after.of.get(seq)).toEqual(place)
  })
})

test('a link between tasks runs from one to the other in straight lines', () => {
  for (const to of [
    [1, 0],
    [4, 3],
    [-3, 2],
    [0, -5],
  ] as const) {
    const way = route([0, 0], to)
    expect(way[0]).toEqual([0, 0])
    expect(way.at(-1)).toEqual(to)
    for (const [i, [x, y]] of way.slice(1).entries()) {
      const [fromX, fromY] = way[i] ?? [NaN, NaN]
      expect(x === fromX || y === fromY).toBe(true)
    }
  }
})

describe("a task's blocks", () => {
  const body = 'Ship it\n\n- [ ] Build\n- [ ] For alex: approve\n- [ ] Release'

  test('there is one for each step, built as each is done', () => {
    expect(blocks([0, 'task', LEAD, { body }])).toEqual(['planned', 'planned', 'planned'])
    expect(
      blocks(
        [0, 'task', LEAD, { body }],
        [1, 'claim', CODEX, { ref: 1 }],
        [2, 'step', CODEX, { ref: 1 }],
      ),
    ).toEqual(['built', 'planned', 'planned'])
  })

  test('the step an agent is stuck on asks, and they are all built once the task is done', () => {
    const start: Rows = [
      [0, 'task', LEAD, { body }],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'step', CODEX, { ref: 1 }],
    ]
    expect(blocks(...start, [3, 'stuck', CODEX, { ref: 1 }])).toEqual(['built', 'asks', 'planned'])
    expect(blocks(...start, [3, 'response', CODEX, { ref: 1 }])).toEqual([
      'built',
      'built',
      'built',
    ])
  })

  test('a task without steps is one block', () => {
    expect(blocks([0, 'task', LEAD])).toEqual(['planned'])
    expect(blocks([0, 'task', LEAD], [1, 'response', CODEX, { ref: 1 }])).toEqual(['built'])
  })
})

test('an agent stands on the task it holds, rests by its last one, and sleeps once it goes quiet', () => {
  const log = entries([
    [0, 'task', LEAD],
    [0, 'task', LEAD],
    [1, 'claim', CODEX, { ref: 1 }],
    [1, 'claim', CLAUDE, { ref: 2 }],
    [2, 'response', CODEX, { ref: 1 }],
  ])
  const at = (now: number) => {
    const model = new Model(log)
    return workersOf(model.agents(), model, now).map(({ name, task, doing }) => [name, task, doing])
  }
  expect(at(minute(3))).toEqual(
    expect.arrayContaining([
      [CODEX, 1, 'idle'],
      [CLAUDE, 2, 'working'],
    ]),
  )
  expect(at(minute(9))).toEqual(expect.arrayContaining([[CLAUDE, 2, 'quiet']]))
})
