import {
  verifyChain,
  zAppendResult,
  zCreateLinkResult,
  zLinkList,
  zLogPage,
  zProblem,
  zWorkspace,
} from '@mdplane/contract'
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import config from '../wrangler.jsonc?raw'
import {
  age,
  append,
  call,
  createWorkspace,
  expire,
  json,
  ORIGIN,
  rollBack,
  withVars,
  writeFile,
} from './helpers.ts'

const MADE_UP = 'wk_AAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

async function snapshot(response: Response) {
  return {
    status: response.status,
    type: response.headers.get('Content-Type'),
    body: await response.text(),
  }
}

async function createLink(write: string, request: Record<string, unknown>) {
  const response = await call(`${write}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
  return {
    response,
    result: response.status === 201 ? zCreateLinkResult.parse(await json(response)) : null,
  }
}

const problemCode = async (response: Response) => zProblem.parse(await json(response)).code

const secretOf = (link: string) => link.split('.')[1] ?? ''

describe('a link that fails to authorise', () => {
  test('gets the same 404 however it fails', async () => {
    const ws = await createWorkspace()
    const readKey = ws.read.slice(3)

    const { result } = await createLink(ws.write, { tier: 'r' })
    const revoked = (result?.url ?? '').slice(ORIGIN.length)
    await call(`${ws.write}/links/${result?.link.id}`, { method: 'DELETE' })

    const expired = await createWorkspace()
    await expire(expired.id)
    await runDurableObjectAlarm(env.WORKSPACES.getByName(expired.id))

    const failures = [
      `/r/${ws.id}.${'x'.repeat(32)}`, // wrong secret
      `/w/${readKey}`, // a read key presented as a write link
      `/r/${MADE_UP}`, // no such workspace
      `/r/${ws.id}.${secretOf(ws.read).slice(1)}`, // malformed key
      `/q/${readKey}`, // no such tier
      revoked,
      expired.read,
      '/nowhere',
    ]
    const responses = await Promise.all(failures.map(async (path) => snapshot(await call(path))))
    const expected = await snapshot(await call(`/r/${MADE_UP}`))
    expect(expected.status).toBe(404)
    for (const response of responses) expect(response).toEqual(expected)
  })

  test.each(['files/nope.md', 'tasks/1'])('a missing %s looks like a wrong key', async (path) => {
    const ws = await createWorkspace()
    const missing = await snapshot(await call(`${ws.read}/${path}`))
    expect(missing.status).toBe(404)
    expect(missing).toEqual(await snapshot(await call(`/r/${MADE_UP}/${path}`)))
  })
})

function fail(): never {
  throw new Error('storage.internal refused the read')
}

describe('a request that fails', () => {
  test('gives a browser a page and a script problem JSON, and neither says why', async () => {
    const real = env.WORKSPACES
    Object.assign(env, { WORKSPACES: { getByName: fail } })
    try {
      const page = await call(`/r/${MADE_UP}`, { headers: { Accept: 'text/html' } })
      expect(page.status).toBe(500)
      expect(page.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
      expect(page.headers.get('Content-Security-Policy')).toContain("default-src 'self'")
      const html = await page.text()
      expect(html).toContain('Something went wrong')
      expect(html).not.toContain('refused')

      const script = await call(`/r/${MADE_UP}`, { headers: { Accept: 'application/json' } })
      expect(script.status).toBe(500)
      expect(await json(script)).toMatchObject({ code: 'internal_error' })
    } finally {
      Object.assign(env, { WORKSPACES: real })
    }
  })
})

describe('tiers', () => {
  test('each link can only make the requests its tier allows', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'hi' }

    expect((await append(ws.read, comment)).status).toBe(404)
    expect((await append(ws.append, comment)).status).toBe(201)
    expect((await writeFile(ws.append, 'other.md', 'x')).status).toBe(404)
    expect((await call(`${ws.append}/links`)).status).toBe(404)
    expect((await call(`${ws.write}/links`)).status).toBe(200)
  })

  test('responses are never cached and never leak the URL', async () => {
    const ws = await createWorkspace()
    for (const response of [await call(ws.read), await call(`/r/${MADE_UP}`)]) {
      expect(response.headers.get('Cache-Control')).toBe('no-store')
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    }
  })
})

async function scoped() {
  const ws = await createWorkspace()
  await writeFile(ws.write, 'queue.md', 'Top level\n')
  await writeFile(ws.write, 'release/queue.md', 'Release\n')
  await append(ws.append, {
    path: 'queue.md',
    type: 'task',
    author: 'lead@devbox',
    body: 'Secret plan',
  })
  const { result } = await createLink(ws.write, { tier: 'w', folder: 'release' })
  return { ...ws, release: (result?.url ?? '').slice(ORIGIN.length), linkId: result?.link.id }
}

describe('folder links', () => {
  test('only reach files in their folder', async () => {
    const ws = await scoped()
    expect((await call(`${ws.release}/files/release/queue.md`)).status).toBe(200)
    expect((await call(`${ws.release}/files/queue.md`)).status).toBe(404)
    expect((await writeFile(ws.release, 'queue.md', 'x', '"*"')).status).toBe(404)
    const task = { path: 'queue.md', type: 'task', author: 'a', body: 'x' }
    expect((await append(ws.release, task)).status).toBe(404)
    expect((await call(`${ws.release}/search?q=secret`)).status).toBe(200)
    expect(await json(await call(`${ws.release}/search?q=secret`))).toEqual({ results: [] })

    const workspace = zWorkspace.parse(
      await json(await call(ws.release, { headers: { Accept: 'application/json' } })),
    )
    expect(workspace.files.map((f) => f.path)).toEqual(['release/queue.md'])
  })

  test('stop at the folder, not at names that start with it', async () => {
    const ws = await scoped()
    for (const path of ['release-notes/x.md', 'releases.md']) {
      // oxlint-disable-next-line no-await-in-loop -- files are made in order
      await writeFile(ws.write, path, 'Sibling plan\n')
      // oxlint-disable-next-line no-await-in-loop -- one path at a time keeps the failure readable
      const { status } = await call(`${ws.release}/files/${path}`)
      expect({ path, status }).toEqual({ path, status: 404 })
    }
    expect(await json(await call(`${ws.release}/search?q=sibling`))).toEqual({ results: [] })
    const workspace = zWorkspace.parse(
      await json(await call(ws.release, { headers: { Accept: 'application/json' } })),
    )
    expect(workspace.files.map((f) => f.path)).toEqual(['release/queue.md'])
  })

  test('see other entries redacted, with the chain still checkable', async () => {
    const ws = await scoped()
    const page = zLogPage.parse(await json(await call(`${ws.release}/log`)))
    expect(page.entries).toHaveLength(3)
    expect(page.entries[0]).toEqual({
      seq: 1,
      prev: expect.any(String),
      hash: expect.any(String),
      redacted: true,
    })
    expect(page.entries[1]).toMatchObject({ path: 'release/queue.md', type: 'write' })
    expect(JSON.stringify(page)).not.toContain('Secret plan')
    expect(await verifyChain(page.entries)).toEqual({ ok: true, head: page.head.hash })
  })

  test('learn no more from markdown than from JSON', async () => {
    const ws = await scoped()
    const get = async (query: string) => {
      const response = await call(`${ws.release}${query}`, { headers: { Accept: 'text/markdown' } })
      return { status: response.status, text: await response.text() }
    }
    const { text } = await get('/log')
    expect(text.replace(/\d\d:\d\d UTC ln_\w+/, '{when} {who}')).toBe(
      [
        'Cursor: 3 of 3',
        '',
        '- #1 outside your folder',
        '- #2 {when} {who}, write in release/queue.md: version 1',
        '- #3 outside your folder',
        '',
      ].join('\n'),
    )
    // Asking for a type or leaving out an author mustn't say what is behind a number.
    expect((await get('/log?type=task')).text).toBe('No entries. Cursor: 3\n')
    expect((await get('/log?after=2&except=lead@devbox')).text).toBe(
      'Cursor: 3 of 3\n\n- #3 outside your folder\n',
    )
    expect((await get('/log?path=queue.md')).status).toBe(404)
    expect((await get('/search?q=secret')).text).toBe('Nothing found.\n')
    expect((await get('/search?q=top&path=queue.md')).status).toBe(404)
  })

  test('can only create and revoke links inside their folder', async () => {
    const ws = await scoped()
    const outside = await createLink(ws.release, { tier: 'r', folder: 'other' })
    expect(outside.response.status).toBe(422)
    const inside = await createLink(ws.release, { tier: 'a', folder: 'release/notes' })
    expect(inside.result?.link.folder).toBe('release/notes')
    const inherited = await createLink(ws.release, { tier: 'r' })
    expect(inherited.result?.link.folder).toBe('release')

    const listed = zLinkList.parse(await json(await call(`${ws.release}/links`)))
    expect(listed.links.every((l) => l.folder?.startsWith('release'))).toBe(true)

    const all = zLinkList.parse(await json(await call(`${ws.write}/links`)))
    const unscoped = all.links.find((l) => l.folder === null)
    expect((await call(`${ws.release}/links/${unscoped?.id}`, { method: 'DELETE' })).status).toBe(
      404,
    )
  })
})

describe('search', () => {
  test('refuses control characters, which would end the quoted search', async () => {
    const ws = await createWorkspace()
    const response = await call(`${ws.read}/search?q=%00`)
    expect(response.status).toBe(400)
    expect(zProblem.parse(await json(response)).code).toBe('invalid_request')
  })
})

describe('revoking', () => {
  test('stops a link at once, and a link cannot revoke itself', async () => {
    const ws = await createWorkspace()
    const { result } = await createLink(ws.write, { tier: 'a' })
    const link = (result?.url ?? '').slice(ORIGIN.length)
    expect((await call(link)).status).toBe(200)
    expect((await call(`${ws.write}/links/${result?.link.id}`, { method: 'DELETE' })).status).toBe(
      204,
    )
    expect((await call(link)).status).toBe(404)

    const self = zWorkspace.parse(
      await json(await call(ws.write, { headers: { Accept: 'application/json' } })),
    )
    const own = await call(`${ws.write}/links/${self.link.id}`, { method: 'DELETE' })
    expect(zProblem.parse(await json(own))).toMatchObject({ status: 422, code: 'invalid_request' })
  })
})

// A workspace with a file, and an append link with Alex's name on it.
async function withNamedLink() {
  const ws = await createWorkspace()
  await writeFile(ws.write, 'queue.md', '# Queue\n')
  const { result } = await createLink(ws.write, { tier: 'a', name: 'Alex' })
  return { ...ws, id: result?.link.id, alex: (result?.url ?? '').slice(ORIGIN.length) }
}
const addTask = (link: string, author: string) =>
  append(link, { path: 'queue.md', type: 'task', author, body: 'Ship it.' })

describe('a name on a link', () => {
  test('lets that link alone sign as the name, and as nobody else', async () => {
    const ws = await withNamedLink()
    expect((await addTask(ws.alex, 'Alex')).status).toBe(201)
    // An agent handed the link by mistake can't use it as its own.
    expect(await problemCode(await addTask(ws.alex, 'claude@laptop'))).toBe('wrong_author')
    for (const link of [ws.append, ws.write]) {
      expect(await problemCode(await addTask(link, 'Alex'))).toBe('wrong_author')
      expect(await problemCode(await addTask(link, 'ALEX'))).toBe('wrong_author')
      expect((await addTask(link, 'alex@laptop')).status).toBe(201)
    }
  })

  test("keeps an agent from answering a question that is someone else's", async () => {
    const ws = await withNamedLink()
    const about = { path: 'queue.md', ref: 2, author: 'codex@ci' }
    await addTask(ws.append, 'codex@ci')
    const claim = zAppendResult.parse(
      await json(await append(ws.append, { ...about, type: 'claim' })),
    )
    const question = {
      type: 'stuck',
      body: 'For Alex: can this go live?',
      token: claim.lease?.token,
    }
    expect((await append(ws.append, { ...about, ...question })).status).toBe(201)
    const yes = { ...about, type: 'answer', author: 'Alex', body: 'Yes.' }
    expect(await problemCode(await append(ws.append, yes))).toBe('wrong_author')
    expect(await (await call(ws.read)).text()).toContain('#2 stuck')
    expect((await append(ws.alex, yes)).status).toBe(201)
    expect(await (await call(ws.read)).text()).toContain('#2 open')
  })

  test('is on one append link at a time, until the link is revoked', async () => {
    const ws = await withNamedLink()
    for (const request of [
      { tier: 'a', name: 'alex' },
      { tier: 'r', name: 'Jodie' },
      { tier: 'w', name: 'Jodie' },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each one is refused on its own
      expect((await createLink(ws.write, request)).response.status).toBe(422)
    }
    await call(`${ws.write}/links/${ws.id}`, { method: 'DELETE' })
    expect((await addTask(ws.append, 'Alex')).status).toBe(201)
    expect((await createLink(ws.write, { tier: 'a', name: 'alex' })).response.status).toBe(201)
  })

  test("can't be the workspace's own, which no link can sign as either", async () => {
    const ws = await withNamedLink()
    for (const name of ['mdplane', 'MDplane']) {
      // oxlint-disable no-await-in-loop -- each one is refused on its own
      expect(await problemCode(await addTask(ws.append, name))).toBe('wrong_author')
      expect(await problemCode(await addTask(ws.write, name))).toBe('wrong_author')
      expect((await createLink(ws.write, { tier: 'a', name })).response.status).toBe(422)
      // oxlint-enable no-await-in-loop
    }
  })

  test('is in what the link returns, so an agent given it by mistake knows', async () => {
    const ws = await withNamedLink()
    const view = await json(await call(ws.alex, { headers: { Accept: 'application/json' } }))
    expect(zWorkspace.parse(view).link.name).toBe('Alex')
    expect(await (await call(ws.alex)).text()).toContain("This is Alex's own link")
    expect(await (await call(ws.append)).text()).not.toContain('own link, and signs')
  })
})

describe('paths', () => {
  test('cannot escape the workspace or name hidden files', async () => {
    const ws = await createWorkspace()
    const invalid = [
      '..%2Fsecret.md',
      '%2e%2e%2Fsecret.md',
      '.hidden.md',
      'notes/.env.md',
      'a//b.md',
      'plain.txt',
    ]
    for (const path of invalid) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time keeps the failure readable
      const { status } = await writeFile(ws.write, path, 'x')
      expect({ path, status }).toEqual({ path, status: 400 })
    }
    // The URL parser resolves unencoded dot segments before routing, so these never reach a file.
    expect((await writeFile(ws.write, '../secret.md', 'x')).status).toBe(404)
    const workspace = zWorkspace.parse(
      await json(await call(ws.write, { headers: { Accept: 'application/json' } })),
    )
    expect(workspace.files).toEqual([])
  })
})

const HOUR = 60
const LIFETIME = 72 * HOUR * 60_000

async function endOf(ws: { id: string; read: string }) {
  const response = await call(ws.read, { headers: { Accept: 'application/json' } })
  return Date.parse(zWorkspace.parse(await json(response)).expiresAt ?? '')
}
const alarmOf = (id: string) =>
  runInDurableObject(env.WORKSPACES.getByName(id), (_, state) => state.storage.getAlarm())
const isGone = async (id: string) =>
  runInDurableObject(
    env.WORKSPACES.getByName(id),
    (_, { storage }) =>
      storage.sql.exec(`SELECT 1 FROM sqlite_master WHERE name = 'entries'`).toArray().length === 0,
  )

describe('expiry', () => {
  test('ends a workspace when it is due, even before the alarm runs', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await expire(ws.id)
    expect((await call(ws.read)).status).toBe(404)
    expect((await call(`${ws.read}/files/queue.md`)).status).toBe(404)
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'late' }
    expect((await append(ws.append, comment)).status).toBe(404)
  })

  test('the alarm deletes the workspace, and not before it is due', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const stub = env.WORKSPACES.getByName(ws.id)
    expect(await runDurableObjectAlarm(stub)).toBe(true)
    expect((await call(`${ws.read}/files/queue.md`)).status).toBe(200)
    await expire(ws.id)
    // An alarm that came early was set again for the end.
    expect(await runDurableObjectAlarm(stub)).toBe(true)
    expect((await call(`${ws.read}/files/queue.md`)).status).toBe(404)
    expect((await call(ws.write)).status).toBe(404)
  })

  test('is counted from the last entry someone wrote', async () => {
    const ws = await createWorkspace()
    const stub = env.WORKSPACES.getByName(ws.id)
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await age(ws.id, 71 * HOUR)
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'Still going.' }
    const { entry } = zAppendResult.parse(await json(await append(ws.append, comment)))
    expect(await endOf(ws)).toBe(Date.parse(entry.at) + LIFETIME)

    // The alarm set when it was made finds that it goes on, and is set again for the new end.
    await age(ws.id, 2 * HOUR)
    expect(await runDurableObjectAlarm(stub)).toBe(true)
    expect((await call(`${ws.read}/files/queue.md`)).status).toBe(200)
    const end = await endOf(ws)
    expect(end).toBeLessThan(Date.now() + LIFETIME - 119 * 60_000)
    expect(await alarmOf(ws.id)).toBe(end)

    await age(ws.id, 70 * HOUR)
    expect((await call(ws.read)).status).toBe(404)
    await runDurableObjectAlarm(stub)
    expect(await isGone(ws.id)).toBe(true)
  })

  test('is not put off by reading, by renewing a claim or by a claim that runs out', async () => {
    await withVars({ LEASE_SECONDS: '600' }, async () => {
      const ws = await createWorkspace()
      await writeFile(ws.write, 'queue.md', 'Brief\n')
      const post = async (entry: Record<string, unknown>) =>
        zAppendResult.parse(
          await json(await append(ws.append, { path: 'queue.md', author: 'a', ...entry })),
        )
      const task = (await post({ type: 'task', body: 'One.' })).entry.seq
      const claimed = await post({ type: 'claim', ref: task })
      const token = claimed.lease?.token
      const end = Date.parse(claimed.entry.at) + LIFETIME

      await age(ws.id, 5)
      await post({ type: 'claim', ref: task, token })
      await age(ws.id, 5)
      await post({ type: 'claim', ref: task, token, body: 'Still on it.' })
      expect(await endOf(ws)).toBe(end - 10 * 60_000)

      await age(ws.id, 11)
      await runDurableObjectAlarm(env.WORKSPACES.getByName(ws.id))
      const log = zLogPage.parse(await json(await call(`${ws.read}/log`)))
      expect(log.entries.at(-1)).toMatchObject({ type: 'lapse' })
      expect(await endOf(ws)).toBe(end - 21 * 60_000)

      // Taking the task up again is work, whoever does it.
      const again = await post({ type: 'claim', ref: task })
      expect(await endOf(ws)).toBe(Date.parse(again.entry.at) + LIFETIME)
      // So is taking it over with the token that its holder passed on.
      await age(ws.id, 5)
      const taken = await post({ type: 'claim', author: 'b', ref: task, token: again.lease?.token })
      expect(await endOf(ws)).toBe(Date.parse(taken.entry.at) + LIFETIME)
      // Someone who ends a claim has written something. The workspace itself hasn't.
      await age(ws.id, 5)
      const free = { path: 'queue.md', type: 'lapse', author: 'lead', ref: task, body: 'Stopped.' }
      const freed = zAppendResult.parse(await json(await append(ws.write, free)))
      expect(await endOf(ws)).toBe(Date.parse(freed.entry.at) + LIFETIME)
    })
  })

  test('is put off for a workspace from before entries counted, once it is used', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await age(ws.id, 71 * HOUR)
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'Still going.' }
    await append(ws.append, comment)
    await rollBack(ws.id, 10)
    // Its alarm is the first to use it after the deploy.
    await age(ws.id, 2 * HOUR)
    await runDurableObjectAlarm(env.WORKSPACES.getByName(ws.id))
    expect((await append(ws.append, comment)).status).toBe(201)
  })

  test('never comes to a workspace that is kept', async () => {
    // One had an end until now, and the other is made to be kept.
    const due = await createWorkspace()
    let kept = due
    await withVars({ WORKSPACE_TTL_HOURS: '0' }, async () => {
      kept = await createWorkspace()
      await expire(due.id)
      expect((await call(due.read)).status).toBe(200)
    })
    await expire(kept.id)
    expect((await call(kept.read)).status).toBe(200)
    expect(await endOf(kept)).toBeNaN()
  })
})

// One address for every request, so they share a limit.
const createFromOneAddress = () =>
  call('/workspaces', { method: 'POST', headers: { 'CF-Connecting-IP': '192.0.2.1' } })

describe('creating workspaces', () => {
  test('is rate limited per address', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 10; i++) {
      // oxlint-disable-next-line no-await-in-loop -- the limit counts requests in order
      statuses.push((await createFromOneAddress()).status)
    }
    expect(statuses.every((s) => s === 201)).toBe(true)
    const limited = await createFromOneAddress()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
  })
})

const BROWSER = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'

describe('browsers', () => {
  test('get the reader from a working link, under a strict content security policy', async () => {
    const ws = await createWorkspace()
    const response = await call(ws.read, { headers: { Accept: BROWSER } })
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('text/html')
    expect(response.headers.get('Content-Security-Policy')).toContain("script-src 'self'")
    expect(response.headers.get('Content-Security-Policy')).toContain('trusted-types lit-html')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex')
    const html = await response.text()
    expect(html).toContain('id="reader"')
    expect(html).not.toContain(ws.read.split('.')[1])
  })

  test('get the same page for every 404', async () => {
    const ws = await createWorkspace()
    const pages = await Promise.all(
      [`/r/${MADE_UP}`, `/w/${ws.read.slice(3)}`, `${ws.read}/files/nope.md`, '/nowhere'].map(
        async (path) => snapshot(await call(path, { headers: { Accept: BROWSER } })),
      ),
    )
    expect(pages[0]?.status).toBe(404)
    expect(pages[0]?.type).toContain('text/html')
    for (const page of pages) expect(page).toEqual(pages[0])
  })
})

// The config allows comments and trailing commas. Its comments all take whole lines.
const worker = z.object({
  name: z.string().optional(),
  observability: z
    .object({
      logs: z.object({ invocation_logs: z.boolean().optional() }).optional(),
      traces: z.object({ enabled: z.boolean().optional() }).optional(),
    })
    .optional(),
  version_metadata: z.unknown(),
  durable_objects: z.unknown(),
  ratelimits: z.array(z.object({ namespace_id: z.string() }).loose()),
  vars: z.record(z.string(), z.string()),
  workers_dev: z.boolean().optional(),
  preview_urls: z.boolean().optional(),
  limits: z.object({ cpu_ms: z.number().optional() }).optional(),
})
const deployed = worker
  .extend({ env: z.object({ production: worker, open: worker }) })
  .parse(JSON.parse(config.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')))
const production = deployed.env.production
const open = deployed.env.open

describe("Cloudflare's logs", () => {
  test('keep no request URLs, since each one holds a key', () => {
    // Each environment inherits these settings unless it sets its own. Invocation logs are on
    // unless they are turned off.
    const settings = [deployed, production, open].map(
      (target) => target.observability ?? deployed.observability,
    )
    for (const observability of settings) {
      expect(observability?.logs?.invocation_logs).toBe(false)
      expect(observability?.traces?.enabled ?? false).toBe(false)
    }
  })
})

// mdplane.dev is a wrangler environment, which inherits no bindings or vars, so it repeats them
// and could drift from the Worker these tests run.
describe('mdplane.dev', () => {
  test('runs with the bindings and vars that the tests run with', () => {
    // Each Worker counts in its own namespaces.
    const limits = (target: typeof production) =>
      target.ratelimits.map((limit) => ({ ...limit, namespace_id: undefined }))
    // Only the deploy's name differs.
    expect(production.vars).toEqual({ ...deployed.vars, ENVIRONMENT: 'production' })
    expect(production.version_metadata).toEqual(deployed.version_metadata)
    expect(production.durable_objects).toEqual(deployed.durable_objects)
    expect(limits(production)).toEqual(limits(deployed))
  })

  test('is reached only through its zone, where the rate-limiting rule applies', () => {
    expect(production.workers_dev).toBe(false)
    expect(production.preview_urls).toBe(false)
  })

  test('caps the CPU a request can bill, far below the 30 seconds Workers Paid allows', () => {
    // A workspace's object was never held to Workers Free's 10 ms, so a tight cap could stop a
    // full workspace's requests.
    expect(production.limits?.cpu_ms).toBeGreaterThanOrEqual(500)
    expect(production.limits?.cpu_ms).toBeLessThanOrEqual(5000)
  })
})

// `--env open` deploys the preview on workers.dev for a test session. It replaces the Worker the
// tests run, so it must be that Worker in every way but its URL.
describe('the preview, opened for a test', () => {
  test('is the same Worker, with the same bindings, limits and vars', () => {
    expect(open.name).toBe(deployed.name)
    expect(open.vars).toEqual(deployed.vars)
    expect(open.version_metadata).toEqual(deployed.version_metadata)
    expect(open.durable_objects).toEqual(deployed.durable_objects)
    expect(open.ratelimits).toEqual(deployed.ratelimits)
  })

  test('answers on workers.dev, without a URL for each version', () => {
    expect(open.workers_dev).toBe(true)
    expect(open.preview_urls).toBe(false)
  })

  test('has no public URL until a test opens it', () => {
    expect(deployed.workers_dev).toBe(false)
    expect(deployed.preview_urls).toBe(false)
  })
})
