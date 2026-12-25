import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { savedLink, saveLink, tidyLinks } from '../src/saved-links.ts'

const PAST = new Date(Date.now() - 1000).toISOString()
const LATER = new Date(Date.now() + 60 * 60_000).toISOString()

// The parts of Cache Storage that the links use.
beforeEach(() => {
  const stored = new Map<string, Response>()
  const store = {
    keys: async () => [...stored.keys()],
    match: async (key: string) => stored.get(key)?.clone(),
    put: async (key: string, response: Response) => void stored.set(key, response),
    delete: async (key: string) => stored.delete(key),
  }
  vi.stubGlobal('caches', { open: async () => store })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

test('a link outlasts the end it was saved with for as long as its workspace does', async () => {
  await saveLink('going', 'made-up/going', PAST)
  await saveLink('gone', 'made-up/gone', PAST)
  await saveLink('offline', 'made-up/offline', PAST)
  await saveLink('new', 'made-up/new', LATER)
  await saveLink('kept', 'made-up/kept', null)
  // Someone wrote in one of them, so it ends later than it did.
  const endOf = vi.fn<(link: string) => Promise<string | undefined>>(async (link) => {
    if (link === 'made-up/offline') throw new Error('Offline')
    return link === 'made-up/going' ? LATER : undefined
  })
  // A click on a notification opens a link without asking first.
  expect(await savedLink('going')).toBe('made-up/going')

  await tidyLinks(endOf)
  const left = ['going', 'gone', 'offline', 'new', 'kept'].map(async (id) => savedLink(id))
  expect(await Promise.all(left)).toEqual([
    'made-up/going',
    undefined,
    'made-up/offline',
    'made-up/new',
    'made-up/kept',
  ])
  expect(endOf.mock.calls.flat()).toEqual(['made-up/going', 'made-up/gone', 'made-up/offline'])

  // Only the one it couldn't ask about is still due.
  endOf.mockClear()
  await tidyLinks(endOf)
  expect(endOf.mock.calls.flat()).toEqual(['made-up/offline'])
})
