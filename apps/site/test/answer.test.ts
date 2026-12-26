import { describe, expect, test } from 'vitest'
import { ApiError, unansweredBecause } from '../src/api.ts'
import { takesYes } from '../src/reader/answer.ts'

const said = (code: 'not_stuck' | 'task_closed' | 'task_claimed' | 'steps_left') =>
  unansweredBecause(new ApiError(409, { type: '', title: '', status: 409, code }))

test('only an answer that came too late is put down to someone else', () => {
  expect(said('not_stuck')).toBe('Someone else has answered this.')
  expect(said('task_closed')).toBe('Someone else has answered this.')
  expect(said('task_claimed')).toBe('Someone else has taken this on.')
  expect(said('steps_left')).toBe("Couldn't send it. Check your connection and try again.")
})

describe('a question offers Yes', () => {
  test('when yes is an answer to it', () => {
    const questions = [
      'can we merge the approved pull requests?',
      'should gift cards expire after two years?',
      'Is it safe to delete the old client?',
      'OK to deploy',
      'please approve the release',
    ]
    expect(questions.filter((question) => !takesYes(question))).toEqual([])
  })

  test('but not when it offers a choice, or wants a detail as well', () => {
    const questions = [
      'which region is it for?',
      'do Irish customers pay in euros or in pounds?',
      'can I merge it now, or do you want to review it first?',
      'do gift cards expire, and if so, after how long?',
      'Do gift cards expire? If so, how long are they valid?',
      'can you tell me which region to use?',
    ]
    expect(questions.filter(takesYes)).toEqual([])
  })
})
