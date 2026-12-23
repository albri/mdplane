import { expect, test } from 'vitest'
import { Model } from '../src/model.ts'
import { Looked } from '../src/reader/looked.ts'
import { CODEX, entries, LEAD } from './entries.ts'

const model = new Model(
  entries([
    [0, 'task', LEAD],
    [0, 'task', LEAD],
    [1, 'comment', CODEX, { ref: 1 }],
    [2, 'comment', CODEX, { ref: 2 }],
  ]),
)
const fresh = (looked: Looked) =>
  model
    .tasks()
    .filter((task) => looked.isNew(task))
    .map((task) => task.seq)

test('nothing is new on a first visit', () => {
  expect(fresh(new Looked(null, 4))).toEqual([])
})

test('what moved on since an earlier visit is new until it is opened', () => {
  const looked = new Looked(3, 4)
  expect(fresh(looked)).toEqual([2])
  looked.open(2)
  expect(fresh(looked)).toEqual([])
})

test('what arrives with someone watching is not new', () => {
  expect(fresh(new Looked(2, 2))).toEqual([])
})

test('time spent in another tab counts as away, but a glance at one does not', () => {
  const looked = new Looked(2, 2)
  looked.leave(3, 0)
  looked.back(4, 59_000)
  expect(fresh(looked)).toEqual([])
  looked.leave(3, 100_000)
  looked.back(4, 160_000)
  expect(fresh(looked)).toEqual([2])
})
