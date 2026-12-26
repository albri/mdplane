import { Buffer } from 'node:buffer'
import { createDecipheriv, createECDH, hkdfSync } from 'node:crypto'
import { GREETING, zCreateLinkResult, zWorkspace } from '@mdplane/contract'
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { encrypt, isPushService } from '../src/push.ts'
import { LIMITS } from '../src/workspace.ts'
import {
  age,
  append,
  call,
  createWorkspace,
  expire,
  json,
  sleep,
  withVars,
  writeFile,
} from './helpers.ts'

// The browser in RFC 8291's example, and its server. Published keys, used nowhere else.
const BROWSER = {
  private: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  keys: {
    p256dh:
      'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  },
}
const SERVER_PUBLIC =
  'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'

const from64 = (text: string) => Buffer.from(text, 'base64url')
const info = (name: string) => Buffer.from(`Content-Encoding: ${name}\0`)

const derive = (secret: Uint8Array, salt: Buffer, about: Buffer, length: number) =>
  Buffer.from(hkdfSync('sha256', secret, salt, about, length))

// Reads a message as the browser would.
function decrypt(message: Buffer): string {
  const salt = message.subarray(0, 16)
  const sender = message.subarray(21, 86)
  const pair = createECDH('prime256v1')
  pair.setPrivateKey(from64(BROWSER.private))
  const about = Buffer.concat([Buffer.from('WebPush: info\0'), from64(BROWSER.keys.p256dh), sender])
  const secret = derive(pair.computeSecret(sender), from64(BROWSER.keys.auth), about, 32)
  const cipher = createDecipheriv(
    'aes-128-gcm',
    derive(secret, salt, info('aes128gcm'), 16),
    derive(secret, salt, info('nonce'), 12),
  )
  cipher.setAuthTag(message.subarray(-16))
  const text = Buffer.concat([cipher.update(message.subarray(86, -16)), cipher.final()])
  expect(text.at(-1)).toBe(2)
  return text.subarray(0, -1).toString()
}

type Sent = { endpoint: string; headers: Headers; message: { id: string; text: string } }
let sent: Sent[] = []
// What each push service answers, 201 unless a test says otherwise.
let answer: (endpoint: string) => Promise<Response> = async () => new Response(null)

beforeEach(() => {
  sent = []
  answer = async () => new Response(null, { status: 201 })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (typeof url !== 'string' || !Buffer.isBuffer(init?.body)) throw new Error('Not a push')
    const endpoint = url
    sent.push({
      endpoint,
      headers: new Headers(init.headers),
      message: JSON.parse(decrypt(init.body)),
    })
    return answer(endpoint)
  })
})
afterEach(() => vi.restoreAllMocks())

const endpointOf = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`
const subscribe = (link: string, name = 'one', keys = BROWSER.keys, greet?: boolean) =>
  call(`${link}/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ endpoint: endpointOf(name), expirationTime: null, keys, greet }),
  })

const alarm = (id: string) => runDurableObjectAlarm(env.WORKSPACES.getByName(id))
const alarmAt = (id: string) =>
  runInDurableObject(env.WORKSPACES.getByName(id), (_, state) => state.storage.getAlarm())
const timesSent = (name: string) => sent.filter(({ endpoint }) => endpoint.endsWith(name)).length
const texts = () => sent.map(({ message }) => message.text)

async function workspaceWith(...paths: string[]) {
  const ws = await createWorkspace('release')
  for (const path of paths) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order
    expect((await writeFile(ws.write, path, '# Brief\n')).status).toBe(201)
  }
  const post = async (type: string, path: string, more: Record<string, unknown> = {}) => {
    const response = await append(ws.append, { path, type, author: 'codex@ci', ...more })
    expect(response.status).toBe(201)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the append's own tests check it
    return (await json(response)) as {
      entry: { seq: number; at: string }
      lease: { token: string; expiresAt: string } | null
    }
  }
  return { ...ws, post }
}

async function folderLink(write: string, folder: string) {
  const response = await call(`${write}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier: 'r', folder }),
  })
  const { link, url } = zCreateLinkResult.parse(await json(response))
  return { id: link.id, path: new URL(url).pathname }
}

describe('a push message', () => {
  test("matches the RFC's own example", () => {
    const text = 'When I grow up, I want to be a watermelon'
    const salt = from64('DGv6ra1nlYgDCS1FRnbzlw')
    const message = encrypt(text, BROWSER.keys, salt, env.VAPID_KEY)
    expect(message.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })

  test('is signed for its push service, and carries no link', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    const { entry } = await ws.post('task', 'queue.md', { body: 'Draft it.' })
    await ws.post('response', 'queue.md', { ref: entry.seq, body: 'Done.' })
    await alarm(ws.id)
    const [push] = sent
    expect(push?.message).toEqual({ id: ws.id, name: 'release', text: 'The task is done.' })
    expect(Number(push?.headers.get('TTL'))).toBe(24 * 60 * 60)

    const [, token = '', key = ''] =
      /^vapid t=(.+), k=(.+)$/.exec(push?.headers.get('Authorization') ?? '') ?? []
    const [head = '', claims = '', signature = ''] = token.split('.')
    expect(key).toBe(SERVER_PUBLIC)
    const { aud, exp } = JSON.parse(from64(claims).toString())
    expect(aud).toBe('https://fcm.googleapis.com')
    expect(exp * 1000).toBeGreaterThan(Date.now())
    // Push services refuse a token that lasts longer than a day.
    expect(exp * 1000).toBeLessThan(Date.now() + 24 * 60 * 60 * 1000)
    const point = from64(key)
    const jwk = {
      kty: 'EC',
      crv: 'P-256',
      x: point.subarray(1, 33).toString('base64url'),
      y: point.subarray(33).toString('base64url'),
    }
    const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
    const publicKey = await crypto.subtle.importKey('jwk', jwk, algorithm, false, ['verify'])
    const signed = Buffer.from(`${head}.${claims}`)
    expect(await crypto.subtle.verify(algorithm, publicKey, from64(signature), signed)).toBe(true)
  })
})

describe('subscribing', () => {
  test('takes only the endpoints of known push services', async () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/x',
      'https://jmt17.google.com/fcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/x',
      'https://web.push.apple.com/x',
      'https://wns2-par02p.notify.windows.com/w/?token=x',
    ]) {
      expect({ endpoint, ok: isPushService(endpoint) }).toEqual({ endpoint, ok: true })
    }
    for (const endpoint of [
      'http://fcm.googleapis.com/x',
      'https://fcm.googleapis.com:8443/x',
      'https://user@fcm.googleapis.com/x',
      'https://fcm.googleapis.com.example.com/x',
      'https://example.com/fcm.googleapis.com',
      'https://evilpush.apple.com/x',
      'https://x.jmt17.google.com/x',
      'https://storage.googleapis.com/x',
      'https://169.254.169.254/x',
      'https://localhost/x',
      'nonsense',
    ]) {
      expect({ endpoint, ok: isPushService(endpoint) }).toEqual({ endpoint, ok: false })
    }
    const ws = await createWorkspace()
    const refused = await call(`${ws.read}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: 'https://example.com/x', keys: BROWSER.keys }),
    })
    expect(refused.status).toBe(400)
  })

  test('refuses a key that is not on the curve', async () => {
    const ws = await createWorkspace()
    const keys = { ...BROWSER.keys, p256dh: `BA${'A'.repeat(85)}` }
    expect((await subscribe(ws.read, 'one', keys)).status).toBe(400)
  })

  test('needs a link that works, and gets the same 404 without one', async () => {
    const ws = await createWorkspace()
    const wrong = `/r/${ws.id}.${'x'.repeat(32)}`
    const refused = await subscribe(wrong)
    expect(refused.status).toBe(404)
    expect(await refused.text()).toBe(await (await call(wrong)).text())
  })

  test('sends a first message at once to someone who has just asked for them', async () => {
    const ws = await workspaceWith('queue.md')
    expect((await subscribe(ws.read)).status).toBe(204)
    expect(sent).toEqual([])
    expect((await subscribe(ws.read, 'one', BROWSER.keys, true)).status).toBe(204)
    expect(sent.map(({ message }) => message)).toEqual([
      { id: ws.id, name: 'release', text: GREETING, greeting: true },
    ])
  })

  // The page has said nothing yet, so it must hear that nothing will arrive.
  test('says so when the first message is refused, and keeps only why', async () => {
    const ws = await workspaceWith('queue.md')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    answer = async () => Response.json({ reason: 'BadJwtToken' }, { status: 403 })
    expect((await subscribe(ws.read, 'refused', BROWSER.keys, true)).status).toBe(422)
    expect(logged.mock.calls).toEqual([['fcm.googleapis.com answered a push with 403 BadJwtToken']])

    answer = async () => new Response(null, { status: 201 })
    const { entry } = await ws.post('task', 'queue.md', { body: 'One.' })
    await ws.post('response', 'queue.md', { ref: entry.seq, body: 'Done.' })
    await alarm(ws.id)
    expect(timesSent('refused')).toBe(1)
  })

  test('makes room when it is full, from the link that has the most', async () => {
    const ws = await createWorkspace()
    const kept = () =>
      runInDurableObject(env.WORKSPACES.get(env.WORKSPACES.idFromName(ws.id)), (_, state) =>
        state.storage.sql
          .exec<{ endpoint: string }>(`SELECT endpoint FROM push ORDER BY rowid`)
          .toArray()
          .map(({ endpoint }) => endpoint.split('/').at(-1)),
      )
    await subscribe(ws.write, 'lead')
    for (let i = 0; i < LIMITS.subscriptions; i++) {
      // oxlint-disable-next-line no-await-in-loop -- the oldest goes first
      expect((await subscribe(ws.read, `browser-${i}`)).status).toBe(204)
    }
    // The read link gave up its own oldest, not the lead's.
    expect(await kept()).toHaveLength(LIMITS.subscriptions)
    expect((await kept()).slice(0, 2)).toEqual(['lead', 'browser-1'])
    expect((await subscribe(ws.append, 'agent')).status).toBe(204)
    expect((await kept()).slice(0, 2)).toEqual(['lead', 'browser-2'])
    // The same browser asking again takes nobody's place.
    await subscribe(ws.append, 'agent')
    expect(await kept()).toContain('browser-2')
  })

  test('is off without a key that works', async () => {
    const ws = await createWorkspace()
    const pushKey = async () => {
      const response = await call(ws.read, { headers: { Accept: 'application/json' } })
      return zWorkspace.parse(await json(response)).pushKey
    }
    expect(await pushKey()).toBe(SERVER_PUBLIC)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const VAPID_KEY of ['', 'mistyped']) {
      // oxlint-disable-next-line no-await-in-loop -- both change the same variable
      await withVars({ VAPID_KEY }, async () => {
        expect(await pushKey()).toBeNull()
        expect((await subscribe(ws.read)).status).toBe(422)
      })
    }
  })

  test("stays out of an agent's instructions", async () => {
    const ws = await createWorkspace()
    expect(await (await call(ws.write)).text()).not.toContain('/push')
  })
})

describe('news by push', () => {
  test('is the last task closing, once, however long it took', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    await alarm(ws.id)
    const first = await ws.post('task', 'queue.md', { body: 'One.' })
    const second = await ws.post('task', 'queue.md', { body: 'Two.' })
    await ws.post('response', 'queue.md', { ref: first.entry.seq, body: 'Done.' })
    await alarm(ws.id)
    expect(texts()).toEqual([])
    await ws.post('cancel', 'queue.md', { ref: second.entry.seq })
    await alarm(ws.id)
    await alarm(ws.id)
    expect(texts()).toEqual(['The last of 2 tasks was cancelled.'])
  })

  test('is not work that was over before anyone asked', async () => {
    const ws = await workspaceWith('queue.md')
    const { entry } = await ws.post('task', 'queue.md', { body: 'One.' })
    await ws.post('response', 'queue.md', { ref: entry.seq, body: 'Done.' })
    await subscribe(ws.read)
    await alarm(ws.id)
    expect(texts()).toEqual([])
  })

  test('is a claim that ran out, and not one that was renewed', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    const { entry } = await ws.post('task', 'queue.md', {
      body: 'Draft the changelog.\nAll of it.',
    })
    const { lease } = await ws.post('claim', 'queue.md', { ref: entry.seq })
    await age(ws.id, 6)
    await ws.post('claim', 'queue.md', { ref: entry.seq, token: lease?.token })
    await age(ws.id, 6)
    // The first lease is over and the renewed one isn't.
    await alarm(ws.id)
    expect(texts()).toEqual([])
    await age(ws.id, 6)
    await alarm(ws.id)
    expect(texts()).toEqual([
      "codex@ci's claim ran out, so this task is open again: Draft the changelog.",
    ])
  })

  test('is a claim that ran out, at once, even when another is made before its alarm', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    const one = await ws.post('task', 'queue.md', { body: 'One.' })
    const two = await ws.post('task', 'queue.md', { body: 'Two.' })
    await ws.post('claim', 'queue.md', { ref: one.entry.seq })
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) =>
      state.storage.deleteAlarm(),
    )
    await age(ws.id, 11)
    await ws.post('claim', 'queue.md', { ref: two.entry.seq })
    // The alarm goes off by itself. Were it left for the second claim's end, one message would be
    // about both.
    const news = "codex@ci's claim ran out, so this task is open again:"
    await vi.waitFor(() => expect(texts()).toEqual([`${news} One.`]), 2000)
    await age(ws.id, 11)
    await alarm(ws.id)
    expect(texts()).toEqual([`${news} One.`, `${news} Two.`])
  })

  test('is an agent that is stuck, with what it needs', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    const { entry } = await ws.post('task', 'queue.md', { body: 'Deploy billing.' })
    const { lease } = await ws.post('claim', 'queue.md', { ref: entry.seq })
    const body = 'The pipeline needs approval.\nIt has waited 5 minutes.'
    await ws.post('stuck', 'queue.md', { ref: entry.seq, body, token: lease?.token })
    await alarm(ws.id)
    // Putting it first is no news of the agent, and the claim it gave up doesn't run out as well.
    const mark = { path: 'queue.md', type: 'mark', author: 'lead@devbox', level: 'first' }
    expect((await append(ws.write, { ...mark, ref: entry.seq })).status).toBe(201)
    await age(ws.id, 11)
    await alarm(ws.id)
    expect(texts()).toEqual([
      'codex@ci is stuck on “Deploy billing.”: The pipeline needs approval.',
    ])
  })

  test('stays inside the folder of the link that asked', async () => {
    const ws = await workspaceWith('api/queue.md', 'web/queue.md')
    const api = await folderLink(ws.write, 'api')
    await subscribe(api.path, 'api')
    await subscribe(ws.read, 'all')
    const mine = await ws.post('task', 'api/queue.md', { body: 'Mine.' })
    const other = await ws.post('task', 'web/queue.md', { body: 'Not mine.' })
    await ws.post('response', 'api/queue.md', { ref: mine.entry.seq, body: 'Done.' })
    await alarm(ws.id)
    expect(sent.map(({ endpoint, message }) => [endpoint, message.text])).toEqual([
      [endpointOf('api'), 'The task is done.'],
    ])
    await ws.post('response', 'web/queue.md', { ref: other.entry.seq, body: 'Done.' })
    await alarm(ws.id)
    expect(sent.slice(1).map(({ endpoint, message }) => [endpoint, message.text])).toEqual([
      [endpointOf('all'), 'The last of 2 tasks is done.'],
    ])
  })

  test('stops when the link is revoked', async () => {
    const ws = await workspaceWith('api/queue.md')
    const link = await folderLink(ws.write, 'api')
    await subscribe(link.path)
    const { entry } = await ws.post('task', 'api/queue.md', { body: 'One.' })
    await call(`${ws.write}/links/${link.id}`, { method: 'DELETE' })
    await ws.post('response', 'api/queue.md', { ref: entry.seq, body: 'Done.' })
    await alarm(ws.id)
    expect(sent).toEqual([])
  })

  test('drops a browser that is gone, and keeps one whose push service failed', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read, 'gone')
    await subscribe(ws.read, 'failing')
    await subscribe(ws.read, 'unreachable')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    answer = async (endpoint) => {
      if (endpoint.endsWith('unreachable')) throw new Error('No connection')
      return new Response(null, { status: endpoint.endsWith('gone') ? 410 : 500 })
    }
    for (let round = 0; round < 2; round++) {
      // oxlint-disable-next-line no-await-in-loop -- each round closes a task of its own
      const { entry } = await ws.post('task', 'queue.md', { body: 'One.' })
      // oxlint-disable-next-line no-await-in-loop
      await ws.post('response', 'queue.md', { ref: entry.seq, body: 'Done.' })
      // oxlint-disable-next-line no-await-in-loop
      await alarm(ws.id)
    }
    expect(['gone', 'failing', 'unreachable'].map(timesSent)).toEqual([1, 2, 2])
  })

  test('never holds up an append', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    const { entry } = await ws.post('task', 'queue.md', { body: 'One.' })
    await ws.post('response', 'queue.md', { ref: entry.seq, body: 'Done.' })
    // The push service answers once the append is in, or gives up on it.
    const push = { service: 'waiting' }
    answer = async () => {
      for (let i = 0; i < 100 && push.service === 'waiting'; i++) {
        // oxlint-disable-next-line no-await-in-loop -- one object can't settle another's promise
        await sleep(20)
      }
      return new Response(null, { status: push.service === 'waiting' ? 410 : 201 })
    }
    const sending = alarm(ws.id)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await ws.post('comment', 'queue.md', { body: 'Carrying on.' })
    push.service = 'free'
    await sending
    // Had the append waited, the push service would have said the browser was gone.
    const { count } = await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) =>
      state.storage.sql.exec<{ count: number }>(`SELECT COUNT(*) AS count FROM push`).one(),
    )
    expect(count).toBe(1)
  })
})

describe('the alarm', () => {
  test('comes for whichever is first, a claim running out, news or the end', async () => {
    const ws = await workspaceWith('queue.md')
    expect(await alarmAt(ws.id)).toBeGreaterThan(Date.now() + 71 * 60 * 60 * 1000)
    const { entry } = await ws.post('task', 'queue.md', { body: 'One.' })
    const { lease } = await ws.post('claim', 'queue.md', { ref: entry.seq })
    // The log says when it runs out, whether or not there is a browser to tell.
    expect(await alarmAt(ws.id)).toBe(Date.parse(lease?.expiresAt ?? ''))

    await subscribe(ws.read)
    const done = { ref: entry.seq, token: lease?.token, body: 'Done.' }
    const { entry: last } = await ws.post('response', 'queue.md', done)
    // The claim is over, so the news is next, once it has settled.
    expect(await alarmAt(ws.id)).toBeGreaterThan(Date.now() + 10_000)
    expect(await alarmAt(ws.id)).toBeLessThan(Date.now() + 60_000)
    await alarm(ws.id)
    expect(await alarmAt(ws.id)).toBe(Date.parse(last.at) + 72 * 60 * 60 * 1000)
    expect((await call(ws.read)).status).toBe(200)
  })

  test('deletes a workspace that has browsers to tell', async () => {
    const ws = await workspaceWith('queue.md')
    await subscribe(ws.read)
    await expire(ws.id)
    await alarm(ws.id)
    expect((await call(ws.read)).status).toBe(404)
    expect(await alarmAt(ws.id)).toBeNull()
    expect(sent).toEqual([])
  })
})
