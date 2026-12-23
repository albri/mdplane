import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { notifications, startPush } from '../src/notify.ts'
import { pushFor } from '../src/push.ts'

const LINK = 'https://mdplane.test/r/wk_AAAAAAAAAAAA.made-up'
const WORKSPACE = { id: 'wk_AAAAAAAAAAAA', pushKey: 'made-up', expiresAt: null }

// A phone with notifications on. It has no way to make them but push.
const subscribe = vi.fn<() => Promise<object>>()
const unsubscribe = vi.fn<() => Promise<boolean>>(async () => true)
beforeEach(() => {
  const stored = new Map([['mdplane-notify', 'on']])
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  }
  const pushManager = { subscribe, getSubscription: async () => ({ unsubscribe }) }
  const registration = { pushManager }
  const Notification = { permission: 'granted' }
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('Notification', Notification)
  vi.stubGlobal('window', { Notification, PushManager: {}, matchMedia: () => ({ matches: true }) })
  vi.stubGlobal('caches', { delete: async () => true })
  vi.stubGlobal('navigator', {
    serviceWorker: {
      register: async () => registration,
      ready: Promise.resolve(registration),
      getRegistration: async () => registration,
    },
  })
  subscribe.mockResolvedValue({ toJSON: () => ({ endpoint: 'made-up', keys: {} }), unsubscribe })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

// Any link can lead to a workspace that refuses, and that mustn't end the others' notifications.
test('a workspace that refuses a subscription leaves notifications on', async () => {
  for (const status of [404, 429, 500]) {
    vi.stubGlobal('fetch', async () => Response.json({ status }, { status }))
    const push = pushFor(LINK, WORKSPACE)
    // oxlint-disable-next-line no-await-in-loop -- each stubs the same fetch
    await startPush(push)
    expect({ status, state: push?.state, choice: notifications(push) }).toEqual({
      status,
      state: 'failed',
      choice: 'on',
    })
  }
  expect(unsubscribe).not.toHaveBeenCalled()
})

test('a phone whose browser refuses push has them off', async () => {
  subscribe.mockRejectedValue(new Error('No push here'))
  const push = pushFor(LINK, WORKSPACE)
  await startPush(push)
  expect(notifications(push)).toBe('off')
})
