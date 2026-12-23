import { describe, expect, test } from 'vitest'
import { takesYes } from '../src/reader/answer.ts'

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
