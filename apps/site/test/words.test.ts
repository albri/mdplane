import { describe, expect, test } from 'vitest'
import { gist, headline, linkIn, titleIn } from '../src/reader/words.ts'

describe('the line a card takes from a message', () => {
  test('is the first that says something, without its marks', () => {
    const body =
      '# Result\n\n---\n| a | b |\n```sh\npnpm test\n```\n- [x] **Do not** merge `main` yet.'
    expect(gist(body)).toBe('Do not merge main yet.')
  })

  test('is a heading when there is nothing else', () => {
    expect(gist('## Blocked on access\n\n---')).toBe('Blocked on access')
    expect(gist(null)).toBe('')
  })

  test('names an address by where it goes', () => {
    expect(gist('Please review https://github.com/example/helm/pull/212 today')).toBe(
      'Please review helm#212 today',
    )
    expect(gist('See https://www.example.com/runs/7')).toBe('See example.com/runs/7')
  })
})

describe('a title on a card', () => {
  test('is whole up to the length of a long title', () => {
    const title = 'Move `checkout-api` to the shared chart. Then deploy it to staging'
    expect(headline(title)).toBe('Move checkout-api to the shared chart. Then deploy it to staging')
  })

  test('ends with its first thought when it runs on', () => {
    const rest = 'and every other word that somebody thought to put on the same line '.repeat(3)
    expect(headline(`Move billing to the new image. Read the brief ${rest}`)).toBe(
      'Move billing to the new image',
    )
    expect(headline(`Can we merge the approved ones today? If so ${rest}`)).toBe(
      'Can we merge the approved ones today?',
    )
  })

  test('is given in full in its thread, however long', () => {
    const long = 'word '.repeat(400).trim()
    expect(titleIn(`Move \`billing\`: ${long}\nDetails`)).toBe(`Move billing: ${long}`)
  })

  test('is cut between words when there is no better place', () => {
    const cut = headline('word '.repeat(60))
    expect(cut).toMatch(/^(word )+word…$/)
    expect(cut.length).toBeLessThanOrEqual(121)
  })
})

describe('the link beside a question', () => {
  test('is the first web address, named by where it goes and not by what it says', () => {
    const body = 'Approve [helm#212](https://example.com/other), then https://example.org'
    expect(linkIn(body)).toEqual({
      href: 'https://example.com/other',
      name: 'example.com/other',
    })
  })

  test('is never an address that lost its end', () => {
    const address = 'https://example.com/runs/1234567890'
    // Each length puts the cut at a different place in the address.
    for (let n = 560; n <= 610; n += 1) {
      const link = linkIn(`${'x'.repeat(n)} ${address} is the run`)
      expect([undefined, address]).toContain(link?.href)
    }
  })

  test('is left out when there is none, or it stays on this site', () => {
    expect(linkIn('Which region?')).toBeNull()
    expect(linkIn('[here](/demo)')).toBeNull()
    expect(linkIn(null)).toBeNull()
  })
})
