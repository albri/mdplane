import { describe, expect, test } from 'vitest'
import type { Entry } from '@mdplane/contract/core'
import { Model } from '../src/model.ts'
import { feed, type Filter, type Row, taskMatches, thread } from '../src/reader/feed.ts'
import { Scroller } from '../src/reader/scroller.ts'
import { CLAUDE, CODEX, entries, LEAD, LINK } from './entries.ts'

const ALL: Filter = { scope: '', agent: null, query: '' }

// Each row as its kind and the entries it stands for.
const shape = (rows: Row[]) =>
  rows.map((row) => {
    switch (row.kind) {
      case 'added':
        return ['added', ...row.entries.map((e) => e.seq)]
      case 'message':
        return [row.joined ? 'joined' : 'message', row.entry.seq]
      case 'file':
      case 'lapse':
        return [row.kind, row.entry.seq]
      default:
        return [row.kind]
    }
  })

const list = (log: Entry[], filter: Partial<Filter> = {}, seen: number | null = null) =>
  shape(feed(new Model(log), { ...ALL, ...filter }, { seen, day: (at) => at.slice(0, 10) })).filter(
    ([kind]) => kind !== 'day',
  )

const tasksFor = (query: string) =>
  new Model(log)
    .tasks()
    .filter((task) => taskMatches(task, { ...ALL, query }))
    .map(({ seq }) => seq)

const log = entries([
  [0, 'write', LINK],
  [1, 'task', LEAD, { body: 'Upgrade CI' }],
  [1, 'task', LEAD, { body: 'Draft the changelog' }],
  [2, 'claim', CODEX, { ref: 2 }],
  [3, 'comment', CODEX, { ref: 2 }],
  [4, 'comment', CODEX, { ref: 2 }],
  // Only keeps the lease.
  [5, 'claim', CODEX, { ref: 2 }],
  [6, 'comment', CODEX, { ref: 2 }],
  [20, 'comment', CODEX, { ref: 2 }],
  [21, 'comment', CLAUDE, { path: 'notes/ideas.md' }],
])

describe('the messages', () => {
  test('group tasks added together, join a run from one agent and leave renewals out', () => {
    expect(list(log)).toEqual([
      ['file', 1],
      ['added', 2, 3],
      ['message', 4],
      ['joined', 5],
      ['joined', 6],
      ['joined', 8],
      // The same agent on the same task, but long after.
      ['message', 9],
      ['message', 10],
    ])
  })

  test('keep tasks added at different times apart', () => {
    const apart = entries([
      [0, 'task', LEAD],
      [4, 'task', LEAD],
      [8, 'task', LEAD],
      [60, 'task', LEAD],
    ])
    expect(list(apart)).toEqual([
      ['added', 1, 2, 3],
      ['added', 4],
    ])
  })

  test("have a line for each claim that ran out, which isn't anyone's message", () => {
    const gone = entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [11, 'lapse', 'mdplane', { ref: 1 }],
      [12, 'claim', CLAUDE, { ref: 1 }],
      [22, 'lapse', 'mdplane', { ref: 1 }],
    ])
    const rows = [
      ['added', 1],
      ['message', 2],
      ['lapse', 3],
      ['message', 4],
      ['lapse', 5],
    ]
    expect(list(gone)).toEqual(rows)
    const model = new Model(gone)
    const task = model.task(1)
    expect(task && shape(thread(model, task))).toEqual(rows)
    expect([...model.lapses]).toEqual([
      [3, CODEX],
      [5, CLAUDE],
    ])
  })

  test('have the words of whoever ended a claim early', () => {
    const freed = entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'lapse', 'boss@laptop', { ref: 1 }],
    ])
    const rows = [
      ['added', 1],
      ['message', 2],
      ['message', 3],
    ]
    expect(list(freed)).toEqual(rows)
    const model = new Model(freed)
    const task = model.task(1)
    expect(task && shape(thread(model, task))).toEqual(rows)
    expect(task).toMatchObject({ status: 'open', holder: null })
    // It's someone at work here, unlike the workspace itself.
    expect(model.agents().map(({ name }) => name)).toEqual([LEAD, CODEX, 'boss@laptop'])
  })

  test('narrow to a folder, an agent or a search', () => {
    expect(list(log, { scope: 'notes/' })).toEqual([['message', 10]])
    expect(list(log, { agent: LEAD })).toEqual([['added', 2, 3]])
    // A search finds what was said about a task by the task's own words.
    expect(list(log, { query: 'upgrade' }).at(-1)).toEqual(['message', 9])
    expect(list(log, { query: 'changelog' })).toEqual([['added', 3]])
  })

  test('narrow to an entry by its number', () => {
    // One that keeps the lease isn't among the messages, so nothing is found for it.
    expect(['#9', '#3', '3', '#7', '#99'].map((query) => list(log, { query }))).toEqual([
      [['message', 9]],
      [['added', 3]],
      [['added', 3]],
      [],
      [],
    ])
    // The task that an entry is about, and none for an entry that's about no task.
    expect(['#2', '#9', '#10'].map(tasksFor)).toEqual([[2], [2], []])
  })

  test('mark what is new since the last visit, unless everything is', () => {
    expect(list(log, {}, 8).slice(-3)).toEqual([['new'], ['message', 9], ['message', 10]])
    expect(list(log, {}, null)).not.toContainEqual(['new'])
    expect(list(log, {}, 0)).not.toContainEqual(['new'])
    expect(list(log, {}, 10)).not.toContainEqual(['new'])
  })

  test('name each day once', () => {
    const days = entries([
      [0, 'comment', LEAD],
      [1, 'comment', CODEX],
      [24 * 60, 'comment', LEAD],
    ])
    const rows = feed(new Model(days), ALL, { seen: null, day: (at) => at.slice(0, 10) })
    expect(shape(rows)).toEqual([['day'], ['message', 1], ['message', 2], ['day'], ['message', 3]])
  })
})

test("a task's thread folds a run of renewals into the last one", () => {
  const model = new Model(
    entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [5, 'claim', CODEX, { ref: 1 }],
      [9, 'claim', CODEX, { ref: 1 }],
      [10, 'response', CODEX, { ref: 1 }],
    ]),
  )
  const task = model.task(1)
  const rows = task ? thread(model, task) : []
  expect(shape(rows)).toEqual([['added', 1], ['message', 2], ['renewed'], ['message', 5]])
  expect(rows[2]).toMatchObject({ at: '2026-10-28T09:09:00.000Z' })
})

test('a panel stays on the rows it shows when older ones come in above them', () => {
  const talk = Array.from({ length: 400 }, (_, i) => [i * 60, 'comment', LEAD] as const)
  const rows = feed(new Model(entries(talk.map((row) => [...row]))), ALL, {
    seen: null,
    day: () => '',
  })
  const panel = new Scroller(() => undefined)
  const shown = panel.visible(rows.slice(200))
  // Someone is reading, so it doesn't follow what arrives.
  panel.hold()
  panel.grow(200)
  expect(panel.visible(rows)).toEqual(shown)
  expect(panel.missed).toBe(0)
})
