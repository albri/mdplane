import { afterEach, describe, expect, test, vi } from 'vitest'
import { GENESIS } from '@mdplane/contract/core'
import { askedIn, inScope, lapsed, Model, questionOf } from '../src/model.ts'
import { columnsOf } from '../src/reader/board.ts'
import { foldersOf } from '../src/reader/sidebar.ts'
import { CLAUDE, CODEX, entries, LEAD, LINK, START } from './entries.ts'

afterEach(() => vi.useRealTimers())

describe('a task', () => {
  test("is its holder's until the log says otherwise, however long that takes", () => {
    const log = entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [500, 'lapse', 'mdplane', { ref: 1 }],
    ])
    vi.useFakeTimers({ now: START + 499 * 60_000 })
    const model = new Model(log.slice(0, 2), { live: true })
    const held = model.task(1)
    expect(held).toMatchObject({ status: 'claimed', holder: CODEX })
    expect(held && lapsed(held)).toBe(false)

    for (const entry of log.slice(2)) model.add(entry)
    const free = model.task(1)
    expect(free).toMatchObject({ status: 'open', holder: null, turn: { type: 'lapse' } })
    expect(free && lapsed(free)).toBe(true)
    // It's the workspace that says so, which isn't an agent.
    expect(model.agents().map(({ name }) => name)).toEqual([LEAD, CODEX])
  })

  test('knows what put it where it is and what was said last', () => {
    const model = new Model(
      entries([
        [0, 'task', LEAD],
        [1, 'claim', CODEX, { ref: 1 }],
        [2, 'comment', CODEX, { ref: 1 }],
        // Only keeps the lease, so it is neither.
        [3, 'claim', CODEX, { ref: 1 }],
      ]),
    )
    const task = model.task(1)
    expect([task?.turn.seq, task?.latest.seq]).toEqual([2, 3])
  })

  test('is renewed only when its holder claims again', () => {
    const model = new Model(
      entries([
        [0, 'task', LEAD],
        [1, 'claim', CODEX, { ref: 1 }],
        // The holder again, before the lease runs out.
        [2, 'claim', CODEX, { ref: 1 }],
        [12, 'lapse', 'mdplane', { ref: 1 }],
        // The same author once that claim has run out takes the task afresh.
        [13, 'claim', CODEX, { ref: 1 }],
        [23, 'lapse', 'mdplane', { ref: 1 }],
        [24, 'claim', CLAUDE, { ref: 1 }],
        [34, 'lapse', 'mdplane', { ref: 1 }],
        // Back to the first author, after someone else held it.
        [35, 'claim', CODEX, { ref: 1 }],
      ]),
    )
    expect([...model.renewals]).toEqual([3])
  })
})

test('a step moves its task along, not to anyone or anywhere else', () => {
  const body = '- [ ] is a title here\n- [ ] Deploy\nThen, after a minute:\n- [ ] Check the logs\n'
  const model = new Model(
    entries([
      [0, 'task', LEAD, { body }],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'step', CODEX, { ref: 1 }],
      // Still a renewal, though it comes after a step.
      [3, 'claim', CODEX, { ref: 1 }],
    ]),
  )
  expect(model.task(1)).toMatchObject({
    status: 'claimed',
    steps: { done: 1, total: 2 },
    turn: { seq: 2 },
    latest: { seq: 3 },
  })
  expect([...model.steps]).toEqual([[3, 'Deploy']])
  expect([...model.renewals]).toEqual([4])
})

test('a task waits until the ones it needs are finished', () => {
  const log = entries([
    [0, 'task', LEAD],
    [0, 'task', LEAD],
    [0, 'task', LEAD, { body: 'Announce it\nNeeds #1 and #2' }],
    [1, 'claim', CODEX, { ref: 1 }],
    [2, 'response', CODEX, { ref: 1 }],
    [3, 'stuck', CODEX, { ref: 2 }],
    [4, 'cancel', LEAD, { ref: 2 }],
  ])
  const at = (seq: number) => new Model(log.slice(0, seq)).task(3)
  expect(at(4)).toMatchObject({ status: 'waiting', waitingFor: [1, 2] })
  expect(at(6)).toMatchObject({ status: 'waiting', waitingFor: [2] })
  expect(at(7)).toMatchObject({ status: 'open', waitingFor: [] })
})

test('a task waits for work found later that blocks it', () => {
  const log = entries([
    [0, 'task', LEAD],
    [0, 'task', LEAD, { body: 'Announce it\nNeeds #1' }],
    [0, 'task', LEAD],
    [1, 'claim', CODEX, { ref: 3 }],
    [2, 'task', CLAUDE, { body: 'Fix the chart\nBlocks #2, #3' }],
    [3, 'response', LEAD, { ref: 1 }],
    [4, 'stuck', CODEX, { ref: 3 }],
    [5, 'response', CLAUDE, { ref: 5 }],
  ])
  const at = (seq: number) => {
    const model = new Model(log.slice(0, seq))
    return [2, 3].map((n) => [model.task(n)?.status, model.task(n)?.waitingFor])
  }
  // Whoever is already on a task keeps it.
  expect(at(5)).toEqual([
    ['waiting', [1, 5]],
    ['claimed', [5]],
  ])
  expect(at(7)).toEqual([
    ['waiting', [5]],
    ['stuck', [5]],
  ])
  expect(at(8)).toEqual([
    ['open', []],
    ['stuck', []],
  ])
  expect([...new Model(log).needs]).toEqual([
    [2, [1, 5]],
    [3, [5]],
  ])
})

test('a task can wait for one in another file, until that is finished or its file is gone', () => {
  const web = { path: 'web.md' }
  const log = entries([
    [0, 'task', LEAD],
    [0, 'task', LEAD, { ...web, body: 'Show it\nNeeds #1' }],
    [0, 'task', LEAD, { body: 'Test it\nBlocks #2' }],
    [1, 'response', CODEX, { ref: 1 }],
    [2, 'delete', LEAD],
  ])
  const model = new Model([])
  const seen = log.map((item) => {
    model.add(item)
    // Asked for after every entry, so nothing kept from before can stand.
    const task = model.task(2)
    return task && [task.status, task.waitingFor]
  })
  expect(seen).toEqual([
    null,
    ['waiting', [1]],
    ['waiting', [1, 3]],
    ['waiting', [3]],
    ['open', []],
  ])
})

test('an agent that was stuck takes its task afresh, however soon', () => {
  const model = new Model(
    entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'stuck', CODEX, { ref: 1 }],
      [3, 'comment', LEAD, { ref: 1 }],
    ]),
  )
  expect(model.task(1)).toMatchObject({ status: 'stuck', holder: null, turn: { seq: 3 } })
  const [again] = entries([[4, 'claim', CODEX, { ref: 1 }]])
  if (again) model.add({ ...again, seq: 5 })
  expect(model.task(1)).toMatchObject({ status: 'claimed', holder: CODEX, turn: { seq: 5 } })
  expect([...model.renewals]).toEqual([])
})

describe('a workspace', () => {
  test('starts a file over after a delete', () => {
    const rows = entries([
      [0, 'write', LINK],
      [1, 'task', LEAD],
      [2, 'delete', LINK],
      [3, 'write', LINK],
      [4, 'task', LEAD],
    ])
    const model = new Model(rows.slice(0, 3))
    expect(model.paths).toEqual([])
    expect(model.has(2)).toBe(false)
    // The log still names it, so what was said about it can too.
    expect(model.added.get(2)?.body).toBe('task 2')

    for (const entry of rows.slice(3)) model.add(entry)
    expect(model.versions('queue.md').map((e) => e.seq)).toEqual([4])
    expect(model.tasks().map((t) => t.seq)).toEqual([5])
  })

  test('lists who has posted and what each one holds, and never a link', () => {
    const model = new Model(
      entries([
        [0, 'write', LINK],
        [1, 'task', LEAD],
        [2, 'claim', CODEX, { ref: 2 }],
      ]),
    )
    expect(model.agents().map(({ name, task }) => [name, task?.seq ?? null])).toEqual([
      [LEAD, null],
      [CODEX, 2],
    ])
  })

  test('passes over entries outside its link', () => {
    const model = new Model([{ seq: 1, prev: GENESIS, hash: GENESIS, redacted: true }])
    expect(model.entries).toEqual([])
    expect(model.paths).toEqual([])
  })

  test('narrows to a folder or to one file', () => {
    const model = new Model(
      entries([
        [0, 'task', LEAD, { path: 'api/auth.md' }],
        [1, 'task', LEAD, { path: 'api.md' }],
      ]),
    )
    expect(model.tasks('api/').map((t) => t.path)).toEqual(['api/auth.md'])
    expect(model.tasks('api.md').map((t) => t.path)).toEqual(['api.md'])
    expect(model.tasks()).toHaveLength(2)
    expect(inScope('api', 'api/auth.md')).toBe(false)
  })
})

const ref = (n: number) => ({ ref: n })

test('the board sets stuck work apart, then has the order agents read, with what waits and what is for later apart, and the newest result on top', () => {
  const model = new Model(
    entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      // #2 is claimed and given up on.
      [1, 'claim', CLAUDE, ref(2)],
      [11, 'lapse', 'mdplane', ref(2)],
      [12, 'claim', LEAD, ref(3)],
      [13, 'claim', CODEX, ref(4)],
      [14, 'response', CODEX, ref(5)],
      [15, 'cancel', LEAD, ref(6)],
      [15, 'task', LEAD],
      [16, 'stuck', CLAUDE, ref(13)],
      [16, 'task', LEAD, { body: 'Last\nNeeds #1' }],
      [16, 'task', LEAD],
      [17, 'mark', LEAD, { ...ref(1), body: 'Level: later\nLabels: cloud' }],
      [17, 'mark', LEAD, { ...ref(3), body: 'Level: first' }],
      [17, 'mark', LEAD, { ...ref(15), body: 'Level: first' }],
      [17, 'mark', LEAD, { ...ref(2), body: 'Level: first' }],
      [18, 'mark', LEAD, { ...ref(2), body: 'Level: normal' }],
      [18, 'mark', LEAD, { ...ref(16), body: 'Level: first' }],
    ]),
  )
  const { asks, open, claimed, done } = columnsOf(model.tasks())
  expect(asks.map((t) => t.seq)).toEqual([13])
  expect(open.map((t) => t.seq)).toEqual([16, 2, 15, 1])
  // The last one taken up leads, whatever its level.
  expect(claimed.map((t) => t.seq)).toEqual([4, 3])
  expect(done.map((t) => t.seq)).toEqual([6, 5])
  // A mark is by whoever leads, so it says nothing about who holds the task or what they last did.
  expect(claimed[1]).toMatchObject({ holder: LEAD, turn: { seq: 9 }, latest: { seq: 9 } })
})

describe('a question', () => {
  test('is a task whose first line names who should answer', () => {
    expect(questionOf('For alex: can we merge?\nDetails')).toEqual({
      who: 'alex',
      what: 'can we merge?',
    })
    expect(questionOf('For each service: ')).toBeNull()
    expect(questionOf('Deploy for alex: billing')).toBeNull()
    expect(questionOf('Deploy billing\nFor alex: ask first')).toBeNull()
    for (const who of ['Alex', 'Lead', 'Mary Ann']) {
      expect(questionOf(`For ${who}: can the build go out?`)?.who).toBe(who)
    }
    expect(questionOf('For the header and the footer: one set of colours')).toBeNull()
    expect(questionOf('For Alex and Sam: can the build go out?')).toBeNull()
    expect(questionOf('For people on small phones: bigger buttons')).toBeNull()
  })

  test('needs an answer until someone takes it up', () => {
    const rows = entries([
      [0, 'task', CLAUDE, { body: 'For alex: can we merge?' }],
      [1, 'comment', CLAUDE, ref(1)],
      [2, 'comment', LEAD, ref(1)],
      [3, 'claim', LEAD, ref(1)],
    ])
    const model = new Model(rows.slice(0, 3))
    const [asked] = columnsOf(model.tasks()).asks
    expect(asked && askedIn(asked)).toMatchObject({ asked: { seq: 1 }, question: { who: 'alex' } })
    expect(model.agents()).toMatchObject([
      { name: CLAUDE, task: null, asks: { seq: 1 } },
      { name: LEAD, task: null, asks: null },
    ])
    const { asks, claimed } = columnsOf(new Model(rows).tasks())
    expect(asks).toEqual([])
    expect(claimed.map((t) => t.seq)).toEqual([1])
  })

  test('with steps stops asking once answered, and stays quiet after a claim runs out', () => {
    const rows = entries([
      [0, 'task', LEAD, { body: 'For alex: which region?\n- [ ] Deploy' }],
      [1, 'answer', 'Alex', { ...ref(1), body: 'eu-west.' }],
      [2, 'claim', CODEX, ref(1)],
      [20, 'lapse', 'mdplane', ref(1)],
    ])
    for (const read of [2, 4]) {
      const { asks, open } = columnsOf(new Model(rows.slice(0, read)).tasks())
      expect(asks).toEqual([])
      expect(open.map((t) => t.seq)).toEqual([1])
    }
  })

  test('from a stuck agent opens its task again once answered', () => {
    const rows = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [1, 'claim', CODEX, ref(2)],
      [2, 'stuck', CODEX, { ...ref(2), body: 'For alex: can this go out?' }],
      [3, 'comment', LEAD, ref(2)],
      [4, 'answer', 'Alex', { ...ref(2), body: 'Yes.' }],
    ])
    const [stuck] = columnsOf(new Model(rows.slice(0, 5)).tasks()).asks
    expect(stuck && askedIn(stuck)).toMatchObject({
      asked: { seq: 4 },
      question: { who: 'alex', what: 'can this go out?' },
    })
    const { asks, open } = columnsOf(new Model(rows).tasks())
    expect(asks).toEqual([])
    expect(open.map((t) => [t.seq, t.status, t.turn.seq])).toEqual([
      [1, 'open', 1],
      [2, 'open', 6],
    ])
  })
})

test('a task found along the way says who added it, and one from whoever set up the file does not', () => {
  const model = new Model(
    entries([
      [0, 'task', LEAD],
      [1, 'task', CODEX],
      [2, 'task', LEAD],
      [3, 'task', CODEX, { path: 'other.md' }],
    ]),
  )
  expect(model.tasks().map((task) => model.broughtBy(task))).toEqual([null, CODEX, null, null])
})

test('an agent goes by its name without the random end, unless another shares the rest', () => {
  const model = new Model(
    entries([
      [0, 'task', 'claude@laptop-7f3a'],
      [0, 'task', 'claude@laptop-7f3a'],
      [0, 'task', 'codex@ci-a1b2'],
      [0, 'task', 'codex@ci-c3d4'],
      [0, 'task', 'gemini@home-desk'],
    ]),
  )
  const names = model.agents().map(({ name }) => model.shortName(name))
  expect(names).toEqual(['claude@laptop', 'codex@ci-a1b2', 'codex@ci-c3d4', 'gemini@home-desk'])
})

test('files are listed by folder, with the ones at the top first', () => {
  const folders = foldersOf(['api/auth.md', 'api/v2/keys.md', 'queue.md'])
  expect([...folders]).toEqual([
    ['', ['queue.md']],
    ['api/', ['api/auth.md']],
    ['api/v2/', ['api/v2/keys.md']],
  ])
})
