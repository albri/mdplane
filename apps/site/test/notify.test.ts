import { describe, expect, test } from 'vitest'
import { news } from '@mdplane/contract/core'
import { Model } from '../src/model.ts'
import { CLAUDE, CODEX, entries, LEAD } from './entries.ts'

// The news between two points in one log, each given as how many of its entries had arrived.
const between = (log: ReturnType<typeof entries>, from: number, to = log.length) =>
  news(new Model(log.slice(0, to)).tasks(), from)

describe('what is worth coming back for', () => {
  test('is the last task closing, once', () => {
    const log = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'response', CODEX, { ref: 1 }],
      [3, 'cancel', LEAD, { ref: 2 }],
      [4, 'comment', LEAD],
    ])
    expect(between(log, 3, 4)).toBeNull()
    expect(between(log, 4, 5)).toEqual({ seq: 5, text: 'The last of 2 tasks was cancelled.' })
    expect(between(log, 5, 6)).toBeNull()
    // The other way round, the work that was left is done.
    const done = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [1, 'cancel', LEAD, { ref: 2 }],
      [2, 'response', CODEX, { ref: 1 }],
    ])
    expect(between(done, 3)).toEqual({ seq: 4, text: 'The last of 2 tasks is done.' })
  })

  test('is the last task closing when the rest are for later, and not one put off after', () => {
    const rows = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [1, 'mark', LEAD, { ref: 2, body: 'Level: later' }],
      [2, 'response', CODEX, { ref: 1 }],
      [3, 'task', LEAD],
      [3, 'mark', LEAD, { ref: 5, body: 'Level: later' }],
    ])
    expect(news(new Model(rows.slice(0, 4)).tasks(), 3)?.text).toBe('The task is done.')
    expect(news(new Model(rows).tasks(), 4)).toBeNull()
  })

  test('is not a file deleted with its tasks still open', () => {
    const log = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD, { path: 'other.md' }],
      [1, 'response', CODEX, { ref: 1 }],
      [2, 'delete', LEAD, { path: 'other.md' }],
    ])
    expect(between(log, 3)).toBeNull()
  })

  test('is not an empty workspace, or one whose work was over when it was opened', () => {
    expect(news([], 0)).toBeNull()
    const done = entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'response', CODEX, { ref: 1 }],
    ])
    expect(between(done, 3)).toBeNull()
  })

  test('is a claim that ran out, unless someone has taken the task since', () => {
    const log = entries([
      [0, 'task', LEAD, { body: 'Update the API reference\nand its examples' }],
      [1, 'claim', CODEX, { ref: 1 }],
      [11, 'lapse', 'mdplane', { ref: 1, body: `${CODEX}'s claim ran out.` }],
      [12, 'claim', CLAUDE, { ref: 1 }],
    ])
    expect(between(log, 2, 3)).toEqual({
      seq: 3,
      text: "codex@ci's claim ran out, so this task is open again: Update the API reference",
    })
    expect(between(log, 2, 4)).toBeNull()
  })

  test('is not a claim that someone ended, since they know', () => {
    const log = entries([
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'lapse', LEAD, { ref: 1 }],
    ])
    expect(between(log, 2)).toBeNull()
  })

  test('is an agent that is stuck, until someone takes the task up again', () => {
    const log = entries([
      [0, 'task', LEAD, { body: 'Deploy billing' }],
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'stuck', CODEX, { ref: 1, body: 'It needs approval.\nI asked at 09:02.' }],
      [3, 'stuck', CLAUDE, { ref: 2 }],
      [4, 'cancel', LEAD, { ref: 2 }],
      [5, 'claim', CLAUDE, { ref: 1 }],
    ])
    expect(between(log, 3, 4)).toEqual({
      seq: 4,
      text: 'codex@ci is stuck on “Deploy billing”: It needs approval.',
    })
    expect(between(log, 3, 5)?.text).toBe('2 tasks are stuck.')
    // Nothing is left that an agent can do, so the job has stopped without being done.
    expect(between(log, 5, 6)?.text).toBe('The rest is done, but 1 task is still stuck.')
    expect(between(log, 6, 7)).toBeNull()
    expect(between(log, 3, 7)).toBeNull()
  })

  test('names who a stuck agent asks, and is not a claim that ran out once they answer', () => {
    const log = entries([
      [0, 'task', LEAD, { body: 'Deploy billing' }],
      [1, 'claim', CODEX, { ref: 1 }],
      [2, 'stuck', CODEX, { ref: 1, body: 'For alex: can this go out?\nIt adds a region.' }],
      [3, 'answer', 'Alex', { ref: 1, body: 'Yes.' }],
    ])
    expect(between(log, 2, 3)?.text).toBe(
      'codex@ci asks alex about “Deploy billing”: can this go out?',
    )
    expect(between(log, 2, 4)).toBeNull()
  })

  test('is a job held up by a stuck task that others need', () => {
    const log = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [0, 'task', LEAD, { body: 'Announce it\nNeeds #1' }],
      [1, 'stuck', CODEX, { ref: 1 }],
      [2, 'response', CLAUDE, { ref: 2 }],
    ])
    expect(between(log, 4)?.text).toBe(
      "The rest is done, but 1 task is still stuck, and 1 can't start until then.",
    )
  })

  test('is one thing when several claims run out together', () => {
    const log = entries([
      [0, 'task', LEAD],
      [0, 'task', LEAD],
      [1, 'claim', CODEX, { ref: 1 }],
      [1, 'claim', CLAUDE, { ref: 2 }],
      [11, 'lapse', 'mdplane', { ref: 1 }],
      [11, 'lapse', 'mdplane', { ref: 2 }],
    ])
    expect(between(log, 4)?.text).toBe('2 claims ran out, so their tasks are open again.')
  })
})
