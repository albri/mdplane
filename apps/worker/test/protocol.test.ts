import {
  type Entry,
  start,
  verifyChain,
  zAppendResult,
  zCreateLinkResult,
  zCreateWorkspaceResponse,
  zFileView,
  zLogPage,
  zProblem,
  zSearchResults,
  zTaskThread,
  zWorkspace,
  zWriteResult,
} from '@mdplane/contract'
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, test } from 'vitest'
import contract from '../../../packages/contract/openapi.yaml?raw'
import { problem } from '../src/http.ts'
import { LIMITS } from '../src/workspace.ts'
import {
  age,
  append,
  call,
  createWorkspace,
  json,
  ORIGIN,
  rollBack,
  sleep,
  withVars,
  writeFile,
} from './helpers.ts'

const note = { path: 'queue.md', author: 'a' }
const work = { type: 'task', body: 'Do it.' }

const BRIEF = '# Release 2.4\n\nShip on Thursday. Claim a task before you start.\n'

async function withQueue() {
  const ws = await createWorkspace('release-2-4')
  expect((await writeFile(ws.write, 'queue.md', BRIEF)).status).toBe(201)
  const task = zAppendResult.parse(
    await json(
      await append(ws.append, {
        path: 'queue.md',
        type: 'task',
        author: 'lead@devbox',
        body: 'Upgrade CI to Node 22.',
      }),
    ),
  )
  return { ...ws, task: task.entry.seq }
}

async function claim(link: string, ref: number, author: string, token?: string) {
  return append(link, { path: 'queue.md', type: 'claim', author, ref, ...(token && { token }) })
}

async function claimed(link: string, ref: number, author: string) {
  const { lease } = zAppendResult.parse(await json(await claim(link, ref, author)))
  if (!lease) throw new Error('A claim returns a lease')
  return lease
}

const LEAD = 'lead@devbox'
const WHY = 'Its machine is down.'

// Ends the claim on a task in the queue.
const free = (link: string, ref: number, more: Record<string, unknown> = {}, key?: string) =>
  append(link, { path: 'queue.md', type: 'lapse', author: LEAD, ref, body: WHY, ...more }, key)

const appended = async (response: Promise<Response>) =>
  zAppendResult.parse(await json(await response))

const posted = (link: string, entry: Record<string, unknown>) =>
  appended(append(link, { ...note, ...entry }))

// Adds a task that says which files it changes.
const changing = async (link: string, files: string, path = 'queue.md') =>
  (await posted(link, { path, type: 'task', body: `Work.\nChanges: ${files}` })).entry.seq

const textOf = async (link: string, query = '') =>
  (await call(`${link}/files/queue.md${query}`)).text()

// Whether the queue tells an agent to wait for a claim to run out.
const told = async (link: string, query = '') =>
  (await textOf(link, query)).includes("Don't stop yet: 1 task is claimed")

type Queue = Awaited<ReturnType<typeof withQueue>>

async function viewOf(ws: Queue, task = ws.task, query = '') {
  const headers = { Accept: 'application/json' }
  const response = await call(`${ws.read}/files/queue.md${query}`, { headers })
  return zFileView.parse(await json(response)).tasks.find(({ seq }) => seq === task)
}

// How long the claim on a task has left, in milliseconds.
const leftOf = async (ws: Queue, task = ws.task) =>
  Date.parse((await viewOf(ws, task))?.leaseExpiresAt ?? '') - Date.now()

// Every entry of a workspace's log, as a link to all of it sees them.
async function logOf(link: string): Promise<Entry[]> {
  const { entries } = zLogPage.parse(await json(await call(`${link}/log`)))
  return entries.flatMap((item) => ('redacted' in item ? [] : [item]))
}
const typesOf = async (link: string) => (await logOf(link)).map(({ type }) => type)

const seqs = async (response: Response | Promise<Response>) =>
  zLogPage.parse(await json(await response)).entries.map((entry) => entry.seq)

const seqOf = async (response: Response) => zAppendResult.parse(await json(response)).entry.seq

const markdown = { headers: { Accept: 'text/markdown' } }

// The cursor of a log page in markdown, from where the instructions say it is.
const cursorOf = (page: string) => Number(/^(?:No entries\. )?Cursor: (\d+)/.exec(page)?.[1])

const taskStatus = async (link: string, seq: number | string) =>
  (await call(`${link}/tasks/${seq}`)).status

async function problemCode(response: Response) {
  return zProblem.parse(await json(response)).code
}

const mark = (link: string, ref: number, what: Record<string, unknown>, key?: string) =>
  append(link, { ...note, type: 'mark', ref, ...what }, key)
const addTask = (ws: Queue, body: string) =>
  append(ws.append, { ...note, type: 'task', body }).then(seqOf)
const jsonOf = async (link: string, query = '') =>
  zFileView.parse(
    await json(
      await call(`${link}/files/queue.md${query}`, { headers: { Accept: 'application/json' } }),
    ),
  )
const nowOf = async (link: string, query = '') => {
  const text = await (await call(`${link}${query}`)).text()
  return text.slice(text.indexOf('- `queue.md`'))
}

// Each ```http block in a markdown text, as an agent would send it. One in a list is indented.
function httpBlocks(text: string) {
  return [...text.matchAll(/```http\n([\s\S]*?)```/g)].map(([, block = '']) => {
    const [head = '', ...body] = block.replace(/^ +/gm, '').split('\n\n')
    const [line = '', ...headers] = head.split('\n')
    const [method = '', url = ''] = line.split(' ')
    return {
      method,
      url,
      headers: Object.fromEntries(headers.map((header) => header.split(': '))),
      body: body.join('\n\n'),
    }
  })
}

describe('the root', () => {
  test('tells an agent with no link how to start a job', async () => {
    // Claude Code's WebFetch, curl, and a client that sends no Accept at all.
    for (const accept of ['text/markdown, text/html, */*', '*/*', null]) {
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      const response = await call('/', accept === null ? {} : { headers: { Accept: accept } })
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8')
      expect(response.headers.get('Vary')).toBe('Accept, User-Agent')
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      const text = await response.text()
      expect(text).toContain(`POST ${ORIGIN}/workspaces`)
      expect(text).not.toContain('{{')
    }
  })

  test('gives browsers and link previews the landing page', async () => {
    const browser = { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }
    const preview = { Accept: '*/*', 'User-Agent': 'LinkedInBot/1.0 (compatible; Mozilla/5.0)' }
    for (const headers of [browser, preview]) {
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      const response = await call('/', { headers })
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toContain('text/html')
      expect(response.headers.get('Content-Security-Policy')).toContain('trusted-types lit-html')
      // The landing page holds no key, so search engines may index it.
      expect(response.headers.get('X-Robots-Tag')).toBeNull()
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      expect(await response.text()).toContain('<h1')
    }
  })

  test('its requests work as written', async () => {
    const [create, task, ...rest] = httpBlocks(await (await call('/')).text())
    if (!create || !task) throw new Error('The start text has two requests')
    expect(rest).toEqual([])
    const created = await call(create.url.slice(ORIGIN.length), create)
    expect(created.status).toBe(201)
    const write = zCreateWorkspaceResponse.parse(await json(created)).links.write
    const link = write.slice(ORIGIN.length)
    await writeFile(link, 'queue.md', 'Brief\n')
    const added = await call(task.url.replace('$WRITE', link), {
      method: task.method,
      headers: { ...task.headers, 'Idempotency-Key': crypto.randomUUID() },
      body: task.body,
    })
    expect(added.status).toBe(201)
    const overview = await (await call(link)).text()
    expect(overview).toContain('## Leading the job')
    expect(overview).toMatch(/#2 open: Draft the changelog/)
  })
})

// Static files, which the platform serves before the Worker is asked.
const asset = (path: string) => env.ASSETS.fetch(new URL(path, ORIGIN))

describe('the URLs that responses hand out', () => {
  test('the root links to the contract, for agents and browsers', async () => {
    for (const accept of ['*/*', 'text/html']) {
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      const response = await call('/', { headers: { Accept: accept } })
      const link = response.headers.get('Link') ?? ''
      const [, target = ''] = /^<([^>]+)>; rel="service-desc"$/.exec(link) ?? []
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      const served = await asset(target)
      expect(served.status).toBe(200)
      // Cloudflare compresses this type, and none of the ones for YAML.
      expect(served.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
      // oxlint-disable-next-line no-await-in-loop -- one client after another
      expect(await served.text()).toBe(contract)
    }
  })

  test.each(zProblem.shape.code.options)(
    'the type of %s leads to a page about it',
    async (code) => {
      const { type, title } = zProblem.parse(await json(problem({ status: 400, code })))
      const response = await asset(new URL(type).pathname)
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8')
      expect(await response.text()).toContain(`${title} (${code})`)
    },
  )
})

describe('a workspace', () => {
  test('tells an agent what its link can do and what is happening', async () => {
    const { write, append: appendLink } = await withQueue()
    const text = await (await call(appendLink)).text()
    expect(text).toContain('You have an append link.')
    expect(text).toContain('## Right now')
    expect(text).toMatch(/#2 open: Upgrade CI to Node 22\./)

    const response = await call(write, { headers: { Accept: 'application/json' } })
    const workspace = zWorkspace.parse(await json(response))
    expect(workspace.name).toBe('release-2-4')
    expect(workspace.link.tier).toBe('w')
    expect(workspace.files.map((f) => f.path)).toEqual(['queue.md'])
    expect(response.headers.get('ETag')).toBe(`"${workspace.head.hash}"`)
  })
})

describe('right now', () => {
  test('counts finished tasks, so an agent can tell done from none', async () => {
    const ws = await withQueue()
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    const done = { path: 'queue.md', type: 'response', author: 'codex@ci', ref: ws.task }
    expect((await append(ws.append, { ...done, body: 'CI is green.', token })).status).toBe(201)
    const text = await (await call(ws.read)).text()
    const now = text.slice(text.indexOf('## Right now'))
    expect(now).toContain('- `queue.md`, version 1: 1 done')
    expect(now).not.toContain(`#${ws.task} `)
  })
})

describe('file bodies', () => {
  test('need a precondition, and keep every version', async () => {
    const ws = await createWorkspace()
    const first = await writeFile(ws.write, 'notes/plan.md', 'one\n')
    expect(first.status).toBe(201)
    const etag = first.headers.get('ETag') ?? ''

    expect((await writeFile(ws.write, 'notes/plan.md', 'again\n')).status).toBe(412)
    const bare = await call(`${ws.write}/files/notes/plan.md`, { method: 'PUT', body: 'x' })
    expect(bare.status).toBe(428)
    expect(await problemCode(bare)).toBe('precondition_required')

    const second = await writeFile(ws.write, 'notes/plan.md', 'two\n', etag)
    expect(second.status).toBe(200)
    const { entry } = zWriteResult.parse(await json(second))
    expect(entry.version).toBe(2)
    expect((await writeFile(ws.write, 'notes/plan.md', 'three\n', etag)).status).toBe(412)

    const read = (query = '') =>
      call(`${ws.read}/files/notes/plan.md${query}`, { headers: { Accept: 'application/json' } })
    expect(zFileView.parse(await json(await read())).body).toBe('two\n')
    const past = zFileView.parse(await json(await read('?at=1')))
    expect(past).toMatchObject({ body: 'one\n', version: 1, at: 1 })
  })

  test('a deleted file is gone, but its history can still be read', async () => {
    const ws = await withQueue()
    const current = await call(`${ws.write}/files/queue.md`)
    const etag = current.headers.get('ETag') ?? ''
    const deleted = await call(`${ws.write}/files/queue.md`, {
      method: 'DELETE',
      headers: { 'If-Match': etag },
    })
    expect(deleted.status).toBe(200)
    expect((await call(`${ws.read}/files/queue.md`)).status).toBe(404)
    expect((await claim(ws.append, ws.task, 'codex@ci')).status).toBe(404)
    const before = await call(`${ws.read}/files/queue.md?at=2`)
    expect(await before.text()).toContain('Upgrade CI to Node 22.')
  })

  test('render as markdown with the tasks and log after the brief', async () => {
    const ws = await withQueue()
    await claim(ws.append, ws.task, 'codex@ci')
    const text = await (await call(`${ws.read}/files/queue.md`)).text()
    expect(text.startsWith(BRIEF.trimEnd())).toBe(true)
    expect(text).toMatch(/#2 claimed by codex@ci until \d\d:\d\d UTC: Upgrade CI/)
    // The task says who has claimed it, so the log doesn't say it again.
    expect(text).not.toContain('claim on #2')
  })
})

describe('one task', () => {
  test('reads with everything said about it, even after it was finished', async () => {
    const ws = await withQueue()
    const add = (entry: Record<string, unknown>) =>
      append(ws.append, { path: 'queue.md', author: 'codex@ci', ...entry })
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    const now = await (await call(`${ws.read}/tasks/${ws.task}`)).text()
    expect(now).toMatch(/- #2 claimed by codex@ci until \d\d:\d\d UTC: Upgrade CI to Node 22\./)
    await add({ type: 'comment', ref: ws.task, body: 'The cache key changes too.' })
    await add({ type: 'comment', body: 'About the file.' })
    await add({ type: 'response', ref: ws.task, token, body: 'Runs on 22.\n\nTwo jobs moved.' })
    await add({ type: 'comment', ref: ws.task, body: 'Use 22.18, not 22.' })

    const read = (accept: string) =>
      call(`${ws.read}/tasks/${ws.task}`, { headers: { Accept: accept } })
    const thread = zTaskThread.parse(await json(await read('application/json')))
    expect(thread).toMatchObject({
      path: 'queue.md',
      task: { seq: 2, status: 'done', body: 'Upgrade CI to Node 22.', result: 'Runs on 22.' },
    })
    expect(thread.entries.map((entry) => entry.seq)).toEqual([4, 6, 7])
    const text = await (await read('text/markdown')).text()
    expect(text).toContain('- #2 done: Upgrade CI to Node 22. (from lead@devbox)')
    expect(text).toMatch(/response on #2: Runs on 22\.\n {2}\n {2}Two jobs moved\./)
    expect(text).toContain('comment on #2: Use 22.18, not 22.')
    expect(text).not.toContain('About the file.')
  })

  test('is not there for a link that cannot see it, or an entry that is not a task', async () => {
    const ws = await withQueue()
    const { url } = zCreateLinkResult.parse(
      await json(
        await call(`${ws.write}/links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tier: 'r', folder: 'web' }),
        }),
      ),
    )
    expect(await taskStatus(ws.read, ws.task)).toBe(200)
    expect(await taskStatus(new URL(url).pathname, ws.task)).toBe(404)
    expect(await taskStatus(`${ws.read}x`, ws.task)).toBe(404)
    expect(await taskStatus(ws.read, 1)).toBe(404)
    expect(await taskStatus(ws.read, 99)).toBe(404)
    for (const seq of ['two', '0x2', '2e0', '-2', '%202']) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time says which was let through
      expect([seq, await taskStatus(ws.read, seq)]).toEqual([seq, 400])
    }

    const etag = (await call(`${ws.write}/files/queue.md`)).headers.get('ETag') ?? ''
    await call(`${ws.write}/files/queue.md`, { method: 'DELETE', headers: { 'If-Match': etag } })
    expect(await taskStatus(ws.read, ws.task)).toBe(404)
  })
})

describe('the log', () => {
  test('orders concurrent appends into one unbroken chain', async () => {
    const ws = await withQueue()
    const responses = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        append(ws.append, {
          path: 'queue.md',
          type: 'comment',
          author: `agent-${i}`,
          body: `${i}`,
        }),
      ),
    )
    expect(responses.every((r) => r.status === 201)).toBe(true)

    const page = zLogPage.parse(await json(await call(`${ws.read}/log?limit=500`)))
    expect(page.entries.map((e) => e.seq)).toEqual(Array.from({ length: 27 }, (_, i) => i + 1))
    expect(await verifyChain(page.entries)).toEqual({ ok: true, head: page.head.hash })
    expect(page.cursor).toBe(27)
  })

  // JSON can escape half of a surrogate pair, which UTF-8 can't hold, so the stored text would
  // differ from the text that was hashed.
  test('refuses text that is not valid Unicode, so every entry matches its hash', async () => {
    const ws = await withQueue()
    const half = await call(`${ws.append}/appends`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"path":"queue.md","type":"comment","author":"a","body":"half \\ud83d an emoji"}',
    })
    expect(half.status).toBe(400)
    const whole = { path: 'queue.md', type: 'comment', author: 'a', body: 'a whole 😀' }
    expect((await append(ws.append, whole)).status).toBe(201)
    const page = zLogPage.parse(await json(await call(`${ws.read}/log`)))
    expect(await verifyChain(page.entries)).toEqual({ ok: true, head: page.head.hash })
  })

  test('pages with a cursor', async () => {
    const ws = await withQueue()
    const first = zLogPage.parse(await json(await call(`${ws.read}/log?limit=1`)))
    expect(first.entries.map((e) => e.seq)).toEqual([1])
    const rest = zLogPage.parse(await json(await call(`${ws.read}/log?after=${first.cursor}`)))
    expect(rest.entries.map((e) => e.seq)).toEqual([2])
    expect(await verifyChain(rest.entries, first.entries[0]?.hash)).toMatchObject({ ok: true })
  })

  test('a long poll answers as soon as an entry arrives', async () => {
    const ws = await withQueue()
    const started = Date.now()
    const waiting = call(`${ws.read}/log?after=2`, { headers: { Prefer: 'wait=10' } })
    await sleep(50)
    await append(ws.append, {
      path: 'queue.md',
      type: 'comment',
      author: 'lead@devbox',
      body: 'Hello',
    })
    const response = await waiting
    expect(response.headers.get('Preference-Applied')).toBe('wait=10')
    const page = zLogPage.parse(await json(response))
    expect(page.entries).toMatchObject([{ seq: 3, body: 'Hello' }])
    expect(Date.now() - started).toBeLessThan(5000)
  })

  test('a long poll checks its link again after waiting', async () => {
    const ws = await withQueue()
    const created = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'r' }),
    })
    const { link, url } = zCreateLinkResult.parse(await json(created))
    const waiting = call(`${new URL(url).pathname}/log?after=2`, { headers: { Prefer: 'wait=5' } })
    await sleep(50)
    await call(`${ws.write}/links/${link.id}`, { method: 'DELETE' })
    // The new entry wakes the request, which by then belongs to a revoked link.
    await append(ws.append, { path: 'queue.md', type: 'comment', author: 'a', body: 'After' })
    const response = await waiting
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('After')
  })

  test('a long poll with nothing new returns an empty page when the wait is up', async () => {
    const ws = await withQueue()
    const response = await call(`${ws.read}/log?after=2`, { headers: { Prefer: 'wait=1' } })
    const text = await response.text()
    expect(zLogPage.parse(JSON.parse(text))).toMatchObject({ entries: [], cursor: 2 })
    // Agents may still be running the command that the instructions gave before there was markdown.
    // It looks for these.
    expect(text).toContain('"entries":[]')
    expect(text).toContain('"cursor":2,')
  })

  test('a long poll for some types of entry sleeps through the others', async () => {
    const ws = await withQueue()
    const { token } = await claimed(ws.append, 2, 'a')
    const waiting = call(`${ws.read}/log?after=3&type=answer,response`, {
      headers: { Prefer: 'wait=10' },
    })
    await sleep(50)
    await append(ws.append, { ...note, type: 'comment', ref: 2, body: 'Halfway' })
    await claim(ws.append, 2, 'a', token)
    const done = { ...note, type: 'response', ref: 2, token, body: 'Done' }
    const seq = await seqOf(await append(ws.append, done))
    const page = zLogPage.parse(await json(await waiting))
    expect(page).toMatchObject({ entries: [{ seq, body: 'Done' }], cursor: seq })
    // Whoever asks again from where it began gets the same, without the wait.
    const again = await call(`${ws.read}/log?after=3&type=answer,response`)
    expect(zLogPage.parse(await json(again))).toEqual(page)
  })

  // A task can need one outside the folder, and an agent that isn't told when that one ends waits
  // for good. It's told nothing else about what goes on there.
  test('a link to a folder hears of what ends the tasks that its own need, and no more', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'gone.md', 'Brief')
    const gone = await seqOf(await append(ws.append, { ...note, path: 'gone.md', ...work }))
    await writeFile(ws.write, 'api/queue.md', 'Brief')
    const body = `Announce it.\nNeeds #${ws.task}, #${gone}`
    const mine = await seqOf(
      await append(ws.append, { ...note, path: 'api/queue.md', ...work, body }),
    )
    const created = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'r', folder: 'api' }),
    })
    const { pathname } = new URL(zCreateLinkResult.parse(await json(created)).url)
    const heard = (type: string, after = 0) =>
      seqs(call(`${pathname}/log?after=${after}&type=${type}`))
    const wait = async (after: number, act: () => Promise<unknown>) => {
      const query = `after=${after}&type=task,response,cancel,delete`
      const headers = { Prefer: 'wait=10' }
      const reply = call(`${pathname}/log?${query}`, { headers })
      const shown = call(`${pathname}/log?${query}`, {
        headers: { ...headers, ...markdown.headers },
      })
      await sleep(50)
      await act()
      const { entries, cursor } = zLogPage.parse(await json(await reply))
      // Whoever reads markdown wakes for the same entry, and learns no more.
      expect(await (await shown).text()).toBe(
        `Cursor: ${cursor} of ${cursor}\n\n- #${cursor} outside your folder\n`,
      )
      return entries
    }
    const remove = (path: string) =>
      call(`${ws.write}/files/${path}`, { method: 'DELETE', headers: { 'If-Match': '*' } })
    expect(await heard('task,write')).toEqual([mine - 1, mine])

    const redacted = { redacted: true, prev: expect.any(String), hash: expect.any(String) }
    const ended = await wait(mine, async () => {
      const other = await seqOf(await append(ws.append, { ...note, ...work }))
      await append(ws.append, { ...note, type: 'cancel', ref: other })
      await append(ws.append, { ...note, type: 'cancel', ref: ws.task })
    })
    expect(ended).toEqual([{ seq: mine + 3, ...redacted }])
    const deleted = await wait(mine + 3, () => remove('gone.md'))
    expect(deleted).toEqual([{ seq: mine + 4, ...redacted }])
    // The task in this one was over before.
    await remove('queue.md')
    // The types it asks for don't narrow these down, or they would say how each task ended.
    for (const type of ['cancel', 'response', 'comment']) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time says which was different
      expect([type, ...(await heard(type))]).toEqual([type, mine + 3, mine + 4])
    }
    expect(await seqs(call(`${ws.read}/log?type=cancel`))).toEqual([mine + 2, mine + 3])
  })

  // An agent that has read up to #2 and then posts can't wait from the number of its own entry: someone
  // else's may have come just before it.
  test('an agent that waits is not woken by what it posts itself', async () => {
    const ws = await withQueue()
    const waiting = call(`${ws.read}/log?after=2&except=lead&type=task,stuck`, {
      headers: { Prefer: 'wait=10' },
    })
    await sleep(50)
    await append(ws.append, { ...note, ...work, author: 'lead' })
    await append(ws.append, { ...note, ...work, author: 'b' })
    await append(ws.append, { ...note, ...work, author: 'lead' })
    expect(await seqs(waiting)).toEqual([4])
    expect(await seqs(call(`${ws.read}/log?after=2&except=lead`))).toEqual([4])
    const quiet = zLogPage.parse(await json(await call(`${ws.read}/log?after=4&except=lead`)))
    expect(quiet).toMatchObject({ entries: [], cursor: 5 })
    expect((await call(`${ws.read}/log?except=`)).status).toBe(400)
  })

  test('a link to a folder is not told who wrote an entry outside it', async () => {
    const ws = await withQueue()
    const created = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'r', folder: 'api' }),
    })
    const { pathname } = new URL(zCreateLinkResult.parse(await json(created)).url)
    const waiting = call(`${pathname}/log?after=2&except=b`, { headers: { Prefer: 'wait=10' } })
    await sleep(50)
    await append(ws.append, { ...note, type: 'comment', author: 'b', body: 'Elsewhere' })
    expect(await seqs(waiting)).toEqual([3])
    expect(await seqs(call(`${pathname}/log?after=2&except=b`))).toEqual([3])
  })

  // Whoever took JSON before there was markdown still gets it: `*/*` is curl, and the ones with more
  // in them are Claude Code's WebFetch and a browser.
  test('the log and search answer in markdown only when it is asked for first', async () => {
    const ws = await withQueue()
    const accepts = {
      'application/json': [
        null,
        '*/*',
        'text/markdown, text/html, */*',
        'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      ],
      'text/markdown; charset=utf-8': ['text/markdown', 'text/markdown, */*;q=0.1'],
    }
    for (const path of ['/log', '/search?q=node']) {
      for (const [type, headers] of Object.entries(accepts)) {
        const bodies = new Set<string>()
        for (const accept of headers) {
          // oxlint-disable-next-line no-await-in-loop -- one at a time says which was different
          const response = await call(
            `${ws.read}${path}`,
            accept === null ? {} : { headers: { Accept: accept } },
          )
          expect({ path, accept, type: response.headers.get('Content-Type') }).toEqual({
            path,
            accept,
            type,
          })
          expect(response.headers.get('Vary')).toBe('Accept')
          expect(response.headers.get('Cache-Control')).toBe('no-store')
          // oxlint-disable-next-line no-await-in-loop -- as above
          bodies.add(await response.text())
        }
        expect(bodies.size).toBe(1)
      }
    }
  })

  test('the log in markdown has the entries and the cursor that the JSON has', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'other.md', 'Brief')
    await append(ws.append, { ...note, type: 'comment', ref: 2, author: 'a', body: 'One\nTwo' })
    await append(ws.append, {
      ...note,
      path: 'other.md',
      type: 'comment',
      author: 'b',
      body: 'B',
    })
    await claimed(ws.append, 2, 'a')
    const read = async (query: string) => {
      const page = zLogPage.parse(await json(await call(`${ws.read}/log?${query}`)))
      const text = await (await call(`${ws.read}/log?${query}`, markdown)).text()
      const shown = [...text.matchAll(/^- #(\d+) /gm)].map(([, seq]) => Number(seq))
      expect({ query, shown, cursor: cursorOf(text) }).toEqual({
        query,
        shown: page.entries.map(({ seq }) => seq),
        cursor: page.cursor,
      })
      return { shown, text }
    }
    const all = await read('')
    expect(all.shown).toEqual([1, 2, 3, 4, 5, 6])
    expect(all.text).toMatch(/^- #4 \d\d:\d\d UTC a, comment on #2 in queue\.md: One\n {2}Two$/m)
    expect(all.text).toMatch(/^- #3 \d\d:\d\d UTC ln_\w+, write in other\.md: version 1$/m)
    expect(all.text).not.toMatch(/[0-9a-f]{64}|null/)
    expect((await read('type=comment')).shown).toEqual([4, 5])
    expect((await read('except=a')).shown).toEqual([1, 2, 3, 5])
    expect((await read('after=2&limit=2')).shown).toEqual([3, 4])
    expect((await read('after=6')).shown).toEqual([])
    expect((await read('type=cancel')).shown).toEqual([])
    const one = await read('path=queue.md')
    expect(one.shown).toEqual([1, 2, 4, 6])
    // The same line as in the view of the file.
    const line = /^- #4 .*$/m
    expect(line.exec(one.text)?.[0]).toBe(line.exec(await textOf(ws.read))?.[0])

    // What only a write link can say: whose claim it ended, and what a task's level and labels are now.
    await free(ws.write, 2)
    await mark(ws.write, 2, { level: 'first', labels: ['cloud'] })
    const { text } = await read('after=6')
    expect(text.replaceAll(/\d\d:\d\d UTC/g, '{when}')).toBe(
      [
        'Cursor: 8 of 8',
        '',
        `- #7 {when} ${LEAD}, lapse on #2 in queue.md: ${WHY}`,
        '- #8 {when} a, mark on #2 in queue.md: Level: first',
        '  Labels: cloud',
        '',
      ].join('\n'),
    )
  })

  test('a long poll answers in markdown, with an entry or when the wait is up', async () => {
    const ws = await withQueue()
    const wait = (seconds: number) =>
      call(`${ws.read}/log?after=2&path=queue.md`, {
        headers: { ...markdown.headers, Prefer: `wait=${seconds}` },
      })
    const quiet = await wait(1)
    expect(quiet.headers.get('Preference-Applied')).toBe('wait=1')
    expect(await quiet.text()).toBe('No entries. Cursor: 2\n')
    const waiting = wait(10)
    await sleep(50)
    await append(ws.append, { ...note, type: 'comment', author: 'a', body: 'Hello' })
    const response = await waiting
    expect(response.headers.get('Preference-Applied')).toBe('wait=10')
    expect(await response.text()).toMatch(
      /^Cursor: 3 of 3\n\n- #3 \d\d:\d\d UTC a, comment: Hello\n$/,
    )
  })

  test('a type of entry that does not exist is refused', async () => {
    const ws = await withQueue()
    for (const type of ['', 'tasks', 'task,', 'task response']) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time says which was let through
      const response = await call(`${ws.read}/log?type=${encodeURIComponent(type)}`)
      expect([type, response.status]).toEqual([type, 400])
    }
  })

  // An agent that waits asks for these types. One too few leaves it asleep next to a task it could
  // take, or when it could stop, and one too many wakes it for nothing.
  test('the command for waiting names the types of entry that give an agent something to do', async () => {
    const ws = await withQueue()
    const post = (entry: Record<string, unknown>) =>
      append(ws.append, { ...note, ...entry }).then(seqOf)
    await post({ type: 'task', body: 'Announce it.\nNeeds #2' })
    const { token } = await claimed(ws.append, 2, 'a')
    await post({ type: 'comment', ref: 2, body: 'On it' })
    await post({ type: 'stuck', ref: 2, token, body: 'Which version?' })
    await post({ type: 'answer', ref: 2, body: '22' })
    const again = await claimed(ws.append, 2, 'a')
    await post({ type: 'response', ref: 2, token: again.token, body: 'Done' })
    const dropped = await post({ type: 'task', body: 'Test Node 23.' })
    await append(ws.write, { ...note, type: 'mark', ref: dropped, level: 'later' })
    await append(ws.write, { ...note, type: 'mark', ref: dropped, level: 'normal' })
    await post({ type: 'task', body: `Report on it.\nNeeds #${dropped}` })
    await post({ type: 'cancel', ref: dropped, body: 'Not now' })
    const steps = await post({ type: 'task', body: 'Roll it out.\n\n- [ ] Staging' })
    const last = await claimed(ws.append, steps, 'a')
    await post({ type: 'step', ref: steps, token: last.token, body: 'Staging' })
    await age(ws.id, 11)
    expect(await typesOf(ws.read)).toContain('lapse')
    await writeFile(ws.write, 'other.md', 'Brief')
    const elsewhere = await post({ path: 'other.md', type: 'task', body: 'Ask around.' })
    await post({ type: 'task', body: `Sum it up.\nNeeds #${elsewhere}` })
    await call(`${ws.write}/files/other.md`, { method: 'DELETE', headers: { 'If-Match': '*' } })

    const telling = new Set<string>()
    let before = { open: new Set<number>(), over: true }
    for (const { seq, type } of await logOf(ws.read)) {
      // oxlint-disable-next-line no-await-in-loop -- the file as it was at each entry in turn
      const response = await call(`${ws.read}/files/queue.md?at=${seq}`, {
        headers: { Accept: 'application/json' },
      })
      // oxlint-disable-next-line no-await-in-loop -- as above
      const { tasks } = zFileView.parse(await json(response))
      const takeable = tasks.filter(({ status, level }) => status === 'open' && level !== 'later')
      const open = new Set(takeable.map((task) => task.seq))
      // With nothing open and nothing claimed, nothing more will open by itself.
      const over = open.size === 0 && !tasks.some(({ status }) => status === 'claimed')
      if ([...open].some((task) => !before.open.has(task)) || (over && !before.over)) {
        telling.add(type)
      }
      before = { open, over }
    }
    const instructions = await (await call(ws.append)).text()
    const [, types = ''] = /\/log\?[^"]*&type=([a-z,]+)"/.exec(instructions) ?? []
    expect(types.split(',').toSorted()).toEqual([...telling].toSorted())
  })

  // Eviction tears the object down as hibernation does, once nothing in it is still running. An
  // object that held the waiting request would be billed for every second of the wait.
  test('a long poll waits while the object sleeps', async () => {
    const ws = await withQueue()
    const waiting = call(`${ws.read}/log?after=2`, { headers: { Prefer: 'wait=10' } })
    await sleep(50)
    await evictDurableObject(env.WORKSPACES.getByName(ws.id))
    await append(ws.append, { path: 'queue.md', type: 'comment', author: 'a', body: 'Awake' })
    const page = zLogPage.parse(await json(await waiting))
    expect(page.entries).toMatchObject([{ seq: 3, body: 'Awake' }])
  })

  // Search used to number its rows itself, so an old row's ID can be another entry's `seq`.
  test('search drops what a file said before its rows had the IDs of their entries', async () => {
    const ws = await createWorkspace()
    // Search has no row for an empty file, so each old ID is the `seq` of the entry before.
    await writeFile(ws.write, 'empty.md', '')
    for (const path of ['a.md', 'b.md']) {
      // oxlint-disable-next-line no-await-in-loop -- the log's order decides the old IDs
      await writeFile(ws.write, path, `Old brief of ${path}\n`)
      // oxlint-disable-next-line no-await-in-loop -- as above
      await append(ws.append, {
        path,
        type: 'comment',
        author: 'a',
        body: `Old comment in ${path}`,
      })
    }
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, { storage: { sql } }) => {
      const rows = sql.exec('SELECT text, path, seq FROM search ORDER BY rowid').toArray()
      sql.exec('DELETE FROM search')
      for (const { text, path, seq } of rows) {
        sql.exec('INSERT INTO search VALUES (?, ?, ?)', text, path, seq)
      }
    })
    const found = async (q: string) => {
      const page = zSearchResults.parse(await json(await call(`${ws.read}/search?q=${q}`)))
      return page.results.map(({ path, seq }) => `${path} ${seq}`).toSorted()
    }
    expect(await found('old')).toEqual(['a.md 3', 'a.md null', 'b.md 5', 'b.md null'])
    const etag = async (path: string) =>
      (await call(`${ws.read}/files/${path}`)).headers.get('ETag') ?? ''
    await writeFile(ws.write, 'a.md', 'New brief\n', await etag('a.md'))
    expect(await found('old')).toEqual(['a.md 3', 'b.md 5', 'b.md null'])
    expect(await found('new')).toEqual(['a.md null'])
    await call(`${ws.write}/files/b.md`, {
      method: 'DELETE',
      headers: { 'If-Match': await etag('b.md') },
    })
    expect(await found('old')).toEqual(['a.md 3'])
  })

  test('search finds bodies and entries', async () => {
    const ws = await withQueue()
    const response = await call(`${ws.read}/search?q=thursday`)
    expect(zSearchResults.parse(await json(response)).results).toEqual([
      { path: 'queue.md', seq: null, snippet: expect.stringContaining('**Thursday**') },
    ])
    const entries = zSearchResults.parse(await json(await call(`${ws.read}/search?q="node 22`)))
    expect(entries.results.map((r) => r.seq)).toEqual([ws.task])

    const found = async (q: string) => (await call(`${ws.read}/search?q=${q}`, markdown)).text()
    expect(await found('thursday')).toMatch(/^- The body of queue\.md: [^]*\*\*Thursday\*\*/)
    expect(await found('node')).toMatch(new RegExp(`^- #${ws.task} in queue\\.md: .*\\*\\*Node`))
    expect(await found('nowhere')).toBe('Nothing found.\n')
  })
})

describe('claims and leases', () => {
  test('only one of two simultaneous claims wins', async () => {
    const ws = await withQueue()
    const [a, b] = await Promise.all([
      claim(ws.append, ws.task, 'codex@ci'),
      claim(ws.append, ws.task, 'claude@laptop'),
    ])
    if (!a || !b) throw new Error('Expected two responses')
    expect([a.status, b.status].toSorted((x, y) => x - y)).toEqual([201, 409])
    const loser = zProblem.parse(await json(a.status === 409 ? a : b))
    expect(loser.code).toBe('task_claimed')
    expect(['codex@ci', 'claude@laptop']).toContain(loser.holder)
    expect(loser.retryAfterMs).toBeGreaterThan(0)
  })

  test('two agents with the same name still cannot both win', async () => {
    const ws = await withQueue()
    const responses = await Promise.all([
      claim(ws.append, ws.task, 'claude@laptop'),
      claim(ws.append, ws.task, 'claude@laptop'),
    ])
    expect(responses.map((r) => r.status).toSorted((x, y) => x - y)).toEqual([201, 409])
  })

  test('a renewal keeps the claim and adds nothing to the log', async () => {
    const ws = await withQueue()
    const first = await appended(claim(ws.append, ws.task, 'codex@ci'))
    const token = first.lease?.token
    const before = await logOf(ws.read)
    await age(ws.id, 9)
    const renewed = await appended(claim(ws.append, ws.task, 'codex@ci', token))
    expect(renewed.entry.seq).toBe(first.entry.seq)
    expect(renewed.lease).toMatchObject({ holder: 'codex@ci', token })
    expect(await leftOf(ws)).toBeGreaterThan(9 * 60_000)
    expect((await logOf(ws.read)).map(({ hash }) => hash)).toEqual(before.map(({ hash }) => hash))

    // What someone writes is kept, and so is a change of hands.
    const said = { path: 'queue.md', type: 'claim', ref: ws.task, token }
    await append(ws.append, { ...said, author: 'codex@ci', body: 'The tests take a while.' })
    await append(ws.append, { ...said, author: 'claude@laptop' })
    expect((await logOf(ws.read)).slice(before.length)).toMatchObject([
      { type: 'claim', author: 'codex@ci', body: 'The tests take a while.' },
      { type: 'claim', author: 'claude@laptop', body: null },
    ])
  })

  test('whatever its holder posts on a task renews the claim, and nothing else does', async () => {
    const ws = await withQueue()
    const about = { path: 'queue.md', author: 'codex@ci' }
    const steps = { ...about, type: 'task', body: 'Deploy.\n- [ ] Ship\n- [ ] Check' }
    const ref = await seqOf(await append(ws.append, steps))
    const { token } = await claimed(ws.append, ref, 'codex@ci')
    const left = async (entry: Record<string, unknown>) => {
      await age(ws.id, 2)
      const { lease } = await appended(append(ws.append, { ...about, ...entry }))
      expect(lease).toBeNull()
      return Math.round((await leftOf(ws, ref)) / 60_000)
    }
    expect(await left({ type: 'comment', ref, author: 'claude@laptop', body: 'Hurry.' })).toBe(8)
    expect(await left({ type: 'comment', ref: ws.task, body: 'Another task.' })).toBe(6)
    expect(await left({ type: 'comment', body: 'No task.' })).toBe(4)
    expect(await left({ type: 'comment', ref, body: 'Shipping.' })).toBe(10)
    expect(await left({ type: 'step', ref, body: 'Shipped.', token })).toBe(10)
    // Once the claim has run out, a comment doesn't bring it back.
    await age(ws.id, 11)
    await append(ws.append, { ...about, type: 'comment', ref, body: 'Still on it.' })
    expect((await viewOf(ws, ref))?.status).toBe('open')
  })

  test('a retried renewal renews again, and no answer is kept for one', async () => {
    const ws = await withQueue()
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    const renewal = { path: 'queue.md', type: 'claim', ref: ws.task, author: 'codex@ci', token }
    const ends = []
    for (let i = 0; i < 3; i++) {
      // oxlint-disable no-await-in-loop -- one after another, as an agent would
      const response = await append(ws.append, renewal, 'the-same-key')
      expect(response.headers.has('Idempotent-Replayed')).toBe(false)
      ends.push(zAppendResult.parse(await json(response)).lease?.expiresAt ?? '')
      // So that no two end at the same moment.
      await sleep(10)
      // oxlint-enable no-await-in-loop
    }
    expect(new Set(ends).size).toBe(3)
    expect(ends).toEqual(ends.toSorted())
    expect(await typesOf(ws.read)).toEqual(['write', 'task', 'claim'])
    const { kept } = await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) =>
      state.storage.sql.exec<{ kept: number }>(`SELECT COUNT(*) AS kept FROM idempotency`).one(),
    )
    expect(kept).toBe(0)
  })

  test('a file as it was says who held its tasks, and not until when', async () => {
    const ws = await withQueue()
    const { entry } = await appended(claim(ws.append, ws.task, 'codex@ci'))
    expect(await textOf(ws.append)).toContain(`claimed by codex@ci until `)
    await age(ws.id, 11)
    expect(await textOf(ws.append)).toContain(`#${ws.task} open`)
    expect(await textOf(ws.append, `?at=${entry.seq}`)).toContain(
      `#${ws.task} claimed by codex@ci:`,
    )
    expect(await viewOf(ws, ws.task, `?at=${entry.seq}`)).toMatchObject({
      status: 'claimed',
      holder: 'codex@ci',
      leaseExpiresAt: null,
    })
  })

  // The older version is from before the log said when a claim ran out.
  test.each([11, 9])('claims carry over from version %i of the schema', async (version) => {
    const ws = await withQueue()
    const over = { path: 'queue.md', type: 'task', author: 'lead@devbox', body: 'Another.' }
    const gone = await seqOf(await append(ws.append, over))
    await claimed(ws.append, gone, 'gemini@desktop')
    await age(ws.id, 9)
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    // One more ran out with nothing in the log to say so, as in a full one.
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) => {
      state.storage.sql.exec(`DELETE FROM leases WHERE task = ?`, gone)
    })
    await age(ws.id, 2)
    await rollBack(ws.id, version)

    expect(await viewOf(ws)).toMatchObject({ status: 'claimed', holder: 'codex@ci' })
    expect(Math.round((await leftOf(ws)) / 60_000)).toBe(8)
    expect((await claim(ws.append, ws.task, 'codex@ci', token)).status).toBe(201)
    expect((await viewOf(ws, gone))?.status).toBe('open')
    expect((await logOf(ws.read)).at(-1)).toMatchObject({ type: 'lapse', ref: gone })
    await claimed(ws.append, gone, 'claude@laptop')
  })

  // The code from before claims had a length writes three columns by their place, before the deploy
  // and again if it's taken back.
  test('a claim from before claims had a length keeps its token and its end', async () => {
    const ws = await withQueue()
    await claimed(ws.append, ws.task, 'codex@ci')
    const token = 'Vq3Lm8Xc1Rt6Nb4Kd9Pw'
    const ends = Date.now() + 4 * 60_000
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) => {
      state.storage.sql.exec(`INSERT OR REPLACE INTO leases VALUES (?, ?, ?)`, ws.task, token, ends)
    })
    expect(Date.parse((await viewOf(ws))?.leaseExpiresAt ?? '')).toBe(ends)
    const renewal = { path: 'queue.md', type: 'claim', author: 'codex@ci', ref: ws.task, token }
    const { lease } = await appended(append(ws.append, { ...renewal, minutes: 60 }))
    expect(lease?.token).toBe(token)
    expect(Math.round((await leftOf(ws)) / 60_000)).toBe(60)
    expect((await free(ws.write, ws.task)).status).toBe(201)
    expect((await viewOf(ws))?.status).toBe('open')
  })

  test('a claim lasts as long as it asks to, and no renewal cuts it short', async () => {
    const ws = await withQueue()
    const about = { path: 'queue.md', author: 'codex@ci', ref: ws.task }
    const take = { ...about, type: 'claim' }
    for (const minutes of [0, -5, 1.5, 181, '60']) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, as an agent would
      expect((await append(ws.append, { ...take, minutes })).status).toBe(400)
    }
    const { lease } = await appended(append(ws.append, { ...take, minutes: 180 }))
    const token = lease?.token
    const left = async () => Math.round((await leftOf(ws)) / 60_000)
    expect(await left()).toBe(180)

    await age(ws.id, 30)
    const says = { ...about, type: 'comment', body: 'Halfway.' }
    await append(ws.append, says)
    // What a script from before claims had a length sends.
    await append(ws.append, { ...take, token })
    expect(await left()).toBe(150)
    await age(ws.id, 145)
    await append(ws.append, says)
    expect(await left()).toBe(10)

    // A renewal can ask too, for more or for less, and says nothing in the log.
    const before = await typesOf(ws.read)
    const renew = async (minutes: number) => {
      const renewed = await appended(append(ws.append, { ...take, token, minutes }))
      expect(renewed.lease?.token).toBe(token)
      return left()
    }
    expect(await renew(90)).toBe(90)
    expect(await renew(5)).toBe(5)
    expect(await typesOf(ws.read)).toEqual(before)

    // It runs out like any other.
    await age(ws.id, 6)
    await runDurableObjectAlarm(env.WORKSPACES.getByName(ws.id))
    expect(await typesOf(ws.read)).toEqual([...before, 'lapse'])
  })

  test('a write link can end a claim, which wakes the agents that wait for a task', async () => {
    const ws = await withQueue()
    const take = { path: 'queue.md', type: 'claim', author: 'codex@ci', ref: ws.task, minutes: 60 }
    await append(ws.append, take)
    // What agents that read the instructions wait with, older ones too.
    const [, types] = /&type=([a-z,]+)/.exec(start) ?? []
    const waiting = call(`${ws.append}/log?path=queue.md&after=3&type=${types}`, {
      headers: { Prefer: 'wait=5' },
    })
    await sleep(100)
    const { entry, lease } = await appended(free(ws.write, ws.task))
    expect(lease).toBeNull()
    expect(entry).toMatchObject({ type: 'lapse', author: LEAD, ref: ws.task, body: WHY })
    expect(await seqs(waiting)).toEqual([entry.seq])

    expect(await viewOf(ws)).toMatchObject({ status: 'open', holder: null, leaseExpiresAt: null })
    expect(await textOf(ws.append)).toContain(`${LEAD}, lapse on #${ws.task}: ${WHY}`)
    await claimed(ws.append, ws.task, 'claude@laptop')
    const log = await logOf(ws.read)
    expect(log.map(({ type }) => type)).toEqual(['write', 'task', 'claim', 'lapse', 'claim'])
    expect((await verifyChain(log)).ok).toBe(true)
  })

  test('only a write link that can see the task ends a claim, and nobody as the workspace', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'web/queue.md', 'Web\n')
    const web = { path: 'web/queue.md', author: 'a' }
    const other = await seqOf(await append(ws.append, { ...web, type: 'task', body: 'Style it.' }))
    const make = async (tier: string) => {
      const made = await call(`${ws.write}/links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, folder: 'web' }),
      })
      return zCreateLinkResult.parse(await json(made)).url.slice(ORIGIN.length)
    }
    const [writes, appends] = [await make('w'), await make('a')]
    await claimed(ws.append, ws.task, 'codex@ci')
    await append(ws.append, { ...web, type: 'claim', ref: other })
    const before = await typesOf(ws.read)
    const unknown = await (await free(ws.write.slice(0, -4).concat('AAAA'), ws.task)).text()
    for (const response of [
      await free(ws.append, ws.task),
      await free(ws.read, ws.task),
      await free(appends, other, web),
      await free(writes, ws.task),
    ]) {
      expect(response.status).toBe(404)
      // oxlint-disable-next-line no-await-in-loop -- one after another
      expect(await response.text()).toBe(unknown)
    }
    // Its own file has no such task.
    expect(await problemCode(await free(writes, ws.task, web))).toBe('invalid_ref')
    expect(await problemCode(await free(ws.write, ws.task, { author: 'mdplane' }))).toBe(
      'wrong_author',
    )
    expect((await free(ws.write, ws.task, { body: undefined })).status).toBe(400)
    expect(await typesOf(ws.read)).toEqual(before)
    expect((await free(writes, other, web)).status).toBe(201)
  })

  test("the token of a claim that was ended can't take the task back", async () => {
    const ws = await withQueue()
    const steps = { ...note, type: 'task', body: 'Deploy.\n- [ ] Ship' }
    const ref = await seqOf(await append(ws.append, steps))
    const { token } = await claimed(ws.append, ref, 'codex@ci')
    const seq = await seqOf(await free(ws.write, ref))
    const about = { path: 'queue.md', author: 'codex@ci', ref, body: 'Still here.' }
    for (const type of ['claim', 'step', 'stuck', 'response']) {
      // oxlint-disable-next-line no-await-in-loop -- one after another, as an agent would
      const refused = zProblem.parse(await json(await append(ws.append, { ...about, type, token })))
      expect(refused).toMatchObject({
        code: 'not_claimed',
        detail: `${LEAD} ended the claim on task ${ref} and says why in entry ${seq}. To take the task again, claim it without a token.`,
      })
    }
    // What it says is still welcome, but holds nothing.
    expect((await append(ws.append, { ...about, type: 'comment' })).status).toBe(201)
    expect((await viewOf(ws, ref))?.status).toBe('open')
    const again = await claimed(ws.append, ref, 'codex@ci')
    expect(again.token).not.toBe(token)
    // The token of a claim that only ran out still takes the task up again, as it always has.
    await age(ws.id, 11)
    expect((await claim(ws.append, ref, 'codex@ci', again.token)).status).toBe(201)
  })

  test('ending a claim again ends no other, and only a claimed task has one to end', async () => {
    const ws = await withQueue()
    expect(await problemCode(await free(ws.write, ws.task))).toBe('not_claimed')
    await claimed(ws.append, ws.task, 'codex@ci')
    const first = await free(ws.write, ws.task, {}, 'free-1')
    const seq = await seqOf(first)
    expect(await problemCode(await free(ws.write, ws.task))).toBe('not_claimed')
    const { token } = await claimed(ws.append, ws.task, 'claude@laptop')
    const retried = await free(ws.write, ws.task, {}, 'free-1')
    expect(retried.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await seqOf(retried)).toBe(seq)
    expect(await viewOf(ws)).toMatchObject({ status: 'claimed', holder: 'claude@laptop' })

    const about = { path: 'queue.md', author: 'claude@laptop', ref: ws.task, body: 'x' }
    await append(ws.append, { ...about, type: 'stuck', token })
    expect(await problemCode(await free(ws.write, ws.task))).toBe('not_claimed')
    await append(ws.append, { ...about, type: 'response' })
    expect(await problemCode(await free(ws.write, ws.task))).toBe('task_closed')
  })

  test('the holder renews with its token; anyone can claim once the lease lapses', async () => {
    const ws = await withQueue()
    const first = await claimed(ws.append, ws.task, 'codex@ci')
    expect(first.holder).toBe('codex@ci')
    expect(await problemCode(await claim(ws.append, ws.task, 'codex@ci'))).toBe('task_claimed')
    const renewed = zAppendResult.parse(
      await json(await claim(ws.append, ws.task, 'codex@ci', first.token)),
    )
    expect(renewed.lease?.token).toBe(first.token)
    expect((await claim(ws.append, ws.task, 'claude@laptop')).status).toBe(409)

    await age(ws.id, 11)
    const view = zFileView.parse(
      await json(
        await call(`${ws.read}/files/queue.md`, { headers: { Accept: 'application/json' } }),
      ),
    )
    expect(view.tasks[0]).toMatchObject({ status: 'open', holder: null })
    const next = await claimed(ws.append, ws.task, 'claude@laptop')
    expect(next.token).not.toBe(first.token)
    // The lapsed lease's token is no use once someone else holds the task.
    expect((await claim(ws.append, ws.task, 'codex@ci', first.token)).status).toBe(409)
  })

  test('a claim that runs out adds one entry, which anyone waiting on the log gets', async () => {
    const ws = await withQueue()
    // Only its real alarm wakes them.
    await withVars({ LEASE_SECONDS: '0.3' }, async () => {
      await claimed(ws.append, ws.task, 'codex@ci')
    })
    const wait = { headers: { Prefer: 'wait=5' } }
    const poll = await call(`${ws.append}/log?path=queue.md&after=${ws.task + 1}`, wait)
    const lapse = {
      path: 'queue.md',
      type: 'lapse',
      author: 'mdplane',
      ref: ws.task,
      body: "codex@ci's claim ran out.",
    }
    expect(zLogPage.parse(await json(poll)).entries).toMatchObject([lapse])
    // Neither the next alarm nor the next claim says it again.
    await runDurableObjectAlarm(env.WORKSPACES.getByName(ws.id))
    await claimed(ws.append, ws.task, 'claude@laptop')
    const log = await logOf(ws.read)
    expect(log.map(({ type }) => type)).toEqual(['write', 'task', 'claim', 'lapse', 'claim'])
    expect(log[3]).toMatchObject(lapse)
    expect((await verifyChain(log)).ok).toBe(true)
  })

  test('a claim that is renewed adds it when the last lease ends, and one that is over never does', async () => {
    const ws = await withQueue()
    const about = { path: 'queue.md', author: 'codex@ci' }
    for (const type of ['response', 'stuck', 'cancel']) {
      // oxlint-disable no-await-in-loop -- one after another, as an agent would
      const ref = await seqOf(await append(ws.append, { ...about, type: 'task', body: 'One.' }))
      const { token } = await claimed(ws.append, ref, 'codex@ci')
      const over = { ...about, type, ref, body: 'Over.', ...(type !== 'cancel' && { token }) }
      expect((await append(ws.append, over)).status).toBe(201)
      // oxlint-enable no-await-in-loop
    }
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    await age(ws.id, 9)
    expect((await claim(ws.append, ws.task, 'codex@ci', token)).status).toBe(201)
    await age(ws.id, 2)
    // Every lease but the renewed one would be over by now.
    await runDurableObjectAlarm(env.WORKSPACES.getByName(ws.id))
    expect(await typesOf(ws.read)).not.toContain('lapse')
    await age(ws.id, 9)
    const lapses = (await logOf(ws.read)).filter(({ type }) => type === 'lapse')
    expect(lapses.map(({ ref }) => ref)).toEqual([ws.task])
  })

  test('a claim that runs out comes before what is done next, however late its alarm is', async () => {
    const ws = await withQueue()
    await claimed(ws.append, ws.task, 'codex@ci')
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) =>
      state.storage.deleteAlarm(),
    )
    await age(ws.id, 11)
    const seen = (await logOf(ws.read)).length
    await claimed(ws.append, ws.task, 'claude@laptop')
    expect(await typesOf(ws.read)).toEqual(['write', 'task', 'claim', 'lapse', 'claim'])
    // Even a request that only reads finds it there.
    expect(seen).toBe(4)
  })

  test('a claim that runs out in a deleted file is passed over, and one in a full log is not', async () => {
    const deleted = await withQueue()
    await claimed(deleted.append, deleted.task, 'codex@ci')
    const file = `${deleted.write}/files/queue.md`
    const etag = (await call(file)).headers.get('ETag') ?? ''
    await call(file, { method: 'DELETE', headers: { 'If-Match': etag } })

    const full = await withQueue()
    const { token } = await claimed(full.append, full.task, 'codex@ci')
    await runInDurableObject(env.WORKSPACES.getByName(full.id), (_, state) => {
      state.storage.sql.exec(
        `INSERT INTO entries SELECT ?, at, path, 'comment', author, NULL, 'Last.', NULL, NULL, prev, hash
         FROM entries WHERE seq = 1`,
        LIMITS.entries,
      )
    })
    // A renewal has nothing to add, so an agent can still finish what it holds.
    await age(full.id, 9)
    expect((await claim(full.append, full.task, 'codex@ci', token)).status).toBe(201)
    await age(full.id, 2)
    expect(await typesOf(full.read)).not.toContain('lapse')
    await age(full.id, 9)
    await age(deleted.id, 11)
    await runDurableObjectAlarm(env.WORKSPACES.getByName(full.id))
    await runDurableObjectAlarm(env.WORKSPACES.getByName(deleted.id))
    expect(await typesOf(deleted.read)).toEqual(['write', 'task', 'claim', 'delete'])
    // Nothing else says that it ran out.
    expect(await typesOf(full.read)).toEqual(['write', 'task', 'claim', 'comment', 'lapse'])
    // Or the alarm would go off for it again and again.
    for (const { id } of [deleted, full]) {
      // oxlint-disable-next-line no-await-in-loop -- each has an object of its own
      const next = await runInDurableObject(env.WORKSPACES.getByName(id), (_, state) =>
        state.storage.getAlarm(),
      )
      expect(next).toBeGreaterThan(Date.now() + 60_000)
    }
  })

  test('an agent with nothing left to start is told to stay while a claim can run out', async () => {
    const ws = await withQueue()
    expect(await told(ws.append)).toBe(false)
    const at = await seqOf(await claim(ws.append, ws.task, 'codex@ci'))
    expect(await told(ws.append)).toBe(true)
    // A read link can't take the task over.
    expect(await told(ws.read)).toBe(false)
    await append(ws.append, {
      path: 'queue.md',
      type: 'task',
      author: 'lead@devbox',
      body: 'Draft the changelog.',
    })
    // Now there is something to start. How the file was before that says nothing about now.
    expect(await told(ws.append)).toBe(false)
    expect(await told(ws.append, `?at=${at}`)).toBe(false)
  })

  test('a response completes the task, and only the holder can send it', async () => {
    const ws = await withQueue()
    const lease = await claimed(ws.append, ws.task, 'codex@ci')
    const respond = (author: string, token?: string) =>
      append(ws.append, {
        path: 'queue.md',
        type: 'response',
        author,
        ref: ws.task,
        body: 'Done',
        ...(token && { token }),
      })
    expect(await problemCode(await respond('claude@laptop'))).toBe('task_claimed')
    // The holder's own name isn't enough without the token.
    expect(await problemCode(await respond('codex@ci'))).toBe('task_claimed')
    expect((await respond('codex@ci', lease.token)).status).toBe(201)
    expect(await problemCode(await claim(ws.append, ws.task, 'claude@laptop'))).toBe('task_closed')
    const cancel = append(ws.append, {
      path: 'queue.md',
      type: 'cancel',
      author: 'lead@devbox',
      ref: ws.task,
    })
    expect(await problemCode(await cancel)).toBe('task_closed')
  })

  test('an agent that is stuck gives up its claim, and anyone can take the task up again', async () => {
    const ws = await withQueue()
    const lease = await claimed(ws.append, ws.task, 'codex@ci')
    const stuck = (token?: string) =>
      append(ws.append, {
        path: 'queue.md',
        type: 'stuck',
        author: 'codex@ci',
        ref: ws.task,
        body: 'The deploy needs approval.',
        ...(token && { token }),
      })
    expect(await problemCode(await stuck())).toBe('task_claimed')
    expect((await stuck(lease.token)).status).toBe(201)
    const text = await (await call(ws.read)).text()
    expect(text).toContain('- `queue.md`, version 1: 1 stuck')
    expect(text).toContain(`#${ws.task} stuck: Upgrade CI to Node 22.`)
    // The claim is over, so its token no longer holds the task against anyone.
    const next = await claimed(ws.append, ws.task, 'claude@laptop')
    expect(await problemCode(await stuck(lease.token))).toBe('task_claimed')
    const done = { path: 'queue.md', type: 'response', author: 'claude@laptop', ref: ws.task }
    const finished = await append(ws.append, { ...done, body: 'Approved.', token: next.token })
    expect(finished.status).toBe(201)
    expect(await problemCode(await stuck())).toBe('task_closed')
  })

  test('an answer opens a stuck task again, once', async () => {
    const ws = await withQueue()
    const about = { path: 'queue.md', ref: ws.task }
    const answer = () =>
      append(ws.append, { ...about, type: 'answer', author: 'Alex', body: 'Yes, ship it.' })
    expect(await problemCode(await answer())).toBe('not_stuck')
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    expect(await problemCode(await answer())).toBe('not_stuck')
    const question = 'For alex: can this go out?'
    await append(ws.append, { ...about, type: 'stuck', author: 'codex@ci', body: question, token })
    // A comment says something about a stuck task without freeing it.
    await append(ws.append, { ...about, type: 'comment', author: 'codex@ci', body: 'Still here.' })
    expect(await (await call(ws.read)).text()).toContain(`#${ws.task} stuck`)
    expect((await answer()).status).toBe(201)
    expect(await (await call(ws.read)).text()).toContain(`#${ws.task} open`)
    // Two people can answer at once, and only the first one's counts.
    expect(await problemCode(await answer())).toBe('not_stuck')
    await claimed(ws.append, ws.task, 'claude@laptop')
  })

  test('an open question with steps takes one answer, and stays open', async () => {
    const ws = await withQueue()
    const post = (type: string, more: object) =>
      append(ws.append, { path: 'queue.md', type, author: 'Alex', ...more })
    const body = 'For alex: which region?\n- [ ] Deploy'
    const { entry } = zAppendResult.parse(await json(await post('task', { body })))
    const answer = () => post('answer', { ref: entry.seq, body: 'eu-west.' })
    expect((await answer()).status).toBe(201)
    expect(await (await call(ws.read)).text()).toContain(`#${entry.seq} open`)
    expect(await problemCode(await answer())).toBe('not_stuck')
    await claimed(ws.append, entry.seq, 'codex@ci')
    const lapse = {
      path: 'queue.md',
      type: 'lapse',
      author: 'lead',
      ref: entry.seq,
      body: 'Quiet.',
    }
    expect((await append(ws.write, lapse)).status).toBe(201)
    // The newest turn is the lapse now, but the question has had its answer.
    expect(await problemCode(await answer())).toBe('not_stuck')
    await claimed(ws.append, entry.seq, 'claude@laptop')
    expect(await (await call(`${ws.read}/files/queue.md`)).text()).toContain('eu-west.')
  })

  test('a task with steps is finished only once each one is', async () => {
    const ws = await withQueue()
    const post = (type: string, more: object) =>
      append(ws.append, { path: 'queue.md', type, author: 'codex@ci', ...more })
    // Longer than the part of a body that the overview reads, which mustn't lose count.
    const brief = 'Read the runbook first. '.repeat(20)
    const body = `Deploy billing.\n${brief}\n- [ ] Deploy\n- [ ] Check the logs`
    const { entry } = zAppendResult.parse(await json(await post('task', { body })))
    const ref = entry.seq
    const { token } = await claimed(ws.append, ref, 'codex@ci')
    expect(await problemCode(await post('step', { ref, body: 'Live.' }))).toBe('task_claimed')
    expect((await post('step', { ref, body: 'Live.', token })).status).toBe(201)

    const early = await post('response', { ref, body: 'Done.', token })
    expect(early.status).toBe(409)
    expect(await json(early)).toMatchObject({
      code: 'steps_left',
      detail: `Task ${ref} has 1 of 2 steps done. Next is “Check the logs”. Post a step entry for each one before the response.`,
    })
    const overview = await (await call(ws.read)).text()
    expect(overview).toMatch(
      /claimed by codex@ci until [\d:]+ UTC, 1 of 2 steps done: Deploy billing/,
    )
    const file = await (await call(`${ws.read}/files/queue.md`)).text()
    expect(file).toContain('- [x] Deploy\n  - [ ] Check the logs')

    expect((await post('step', { ref, body: 'No errors.', token })).status).toBe(201)
    expect(await problemCode(await post('step', { ref, body: 'More.', token }))).toBe(
      'invalid_request',
    )
    expect((await post('response', { ref, body: 'Done.', token })).status).toBe(201)
    // The task it started with has none.
    expect(await problemCode(await post('step', { ref: ws.task, body: 'x' }))).toBe(
      'invalid_request',
    )
  })

  test('a task that needs others can be taken only once each is finished', async () => {
    const ws = await withQueue()
    const post = (type: string, more: object) =>
      append(ws.append, { path: 'queue.md', type, author: 'codex@ci', ...more })
    const add = async (body: string) =>
      zAppendResult.parse(await json(await post('task', { body }))).entry.seq
    const other = await add('Draft the changelog.')
    const ref = await add(`Announce the release.\nNeeds #${ws.task}, #${other}`)
    expect(await (await call(ws.read)).text()).toContain(
      `#${ref} waiting for #${ws.task}, #${other}: Announce the release.`,
    )
    for (const type of ['claim', 'stuck', 'response']) {
      // oxlint-disable-next-line no-await-in-loop -- the log keeps the order
      expect(await problemCode(await post(type, { ref, body: 'x' }))).toBe('task_waiting')
    }
    const { token } = await claimed(ws.append, ws.task, 'codex@ci')
    expect((await post('response', { ref: ws.task, body: 'Done.', token })).status).toBe(201)
    const refused = await post('claim', { ref })
    expect(await json(refused)).toMatchObject({
      detail: `Task ${ref} can't start until #${other} is finished.`,
    })
    // A task that nobody needs any more holds nothing up.
    expect((await post('cancel', { ref: other })).status).toBe(201)
    await claimed(ws.append, ref, 'codex@ci')
  })

  test('a task can need only tasks its link can see, and not too many', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'other.md', 'Other\n')
    const add = (path: string, needs: string) =>
      append(ws.append, { path, type: 'task', author: 'a', body: `Next.\nNeeds ${needs}` })
    expect(await problemCode(await add('queue.md', '#999'))).toBe('invalid_ref')
    // The file itself is an entry, but no task.
    expect(await problemCode(await add('queue.md', '#1'))).toBe('invalid_ref')
    await writeFile(ws.write, 'web/queue.md', 'Web\n')
    const made = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'a', folder: 'web' }),
    })
    const { url } = zCreateLinkResult.parse(await json(made))
    const limited = await append(url.slice(ORIGIN.length), {
      path: 'web/queue.md',
      type: 'task',
      author: 'a',
      body: `Next.\nNeeds #${ws.task}`,
    })
    expect(await json(limited)).toMatchObject({
      code: 'invalid_ref',
      detail: `A task can't need #${ws.task}, which is not a task this link can see.`,
    })
    const many = Array.from({ length: LIMITS.needs + 1 }, (_, i) => `#${i + 1}`).join(', ')
    expect(await problemCode(await add('queue.md', many))).toBe('invalid_request')
  })

  test('a task can wait for one in another file', async () => {
    const ws = await withQueue()
    const etag = (await writeFile(ws.write, 'api.md', 'API\n')).headers.get('ETag') ?? ''
    const add = async (path: string, body: string) => {
      const added = await append(ws.append, { path, type: 'task', author: 'a', body })
      expect(added.status).toBe(201)
      return zAppendResult.parse(await json(added)).entry.seq
    }
    const view = async (at = '') => (await call(`${ws.read}/files/queue.md${at}`)).text()
    const api = await add('api.md', 'Send order events.')
    const web = await add('queue.md', `Show the order.\nNeeds #${api}`)
    const fix = await add('api.md', `Fix the clock.\nBlocks #${web}`)
    expect(await view()).toContain(`#${web} waiting for #${api}, #${fix}`)
    expect(await view(`?at=${web}`)).toContain(`#${web} waiting for #${api}:`)
    expect(await (await call(ws.read)).text()).toContain(`#${web} waiting for #${api}, #${fix}`)
    expect(await problemCode(await claim(ws.append, web, 'b'))).toBe('task_waiting')
    // Neither can wait for the other, whichever file each is in.
    const loop = await append(ws.append, {
      path: 'api.md',
      type: 'task',
      author: 'a',
      body: `Loop.\nNeeds #${web}\nBlocks #${api}`,
    })
    expect(await problemCode(loop)).toBe('invalid_request')

    const done = { path: 'api.md', type: 'response', author: 'a', ref: api, body: 'Sent.' }
    expect((await append(ws.append, done)).status).toBe(201)
    expect(await view()).toContain(`#${web} waiting for #${fix}:`)
    // The past keeps what it waited for then.
    expect(await view(`?at=${fix}`)).toContain(`#${web} waiting for #${api}, #${fix}`)
    // A deleted file's tasks hold nothing up.
    const gone = await call(`${ws.write}/files/api.md`, {
      method: 'DELETE',
      headers: { 'If-Match': etag },
    })
    expect(gone.status).toBe(200)
    await claimed(ws.append, web, 'b')
  })

  test('a new task can hold back ones already there', async () => {
    const ws = await withQueue()
    const post = (type: string, more: object) =>
      append(ws.append, { path: 'queue.md', type, author: 'codex@ci', ...more })
    const add = async (body: string) =>
      zAppendResult.parse(await json(await post('task', { body }))).entry.seq
    const held = await add('Deploy web.')
    const next = await add(`Announce it.\nNeeds #${ws.task}`)
    const { token } = await claimed(ws.append, held, 'codex@ci')
    const before = (await json(await call(`${ws.read}/log`))) as { head: { seq: number } }
    const fix = await add(`Fix the chart.\nBlocks #${ws.task}, #${held}, #${next}`)

    const view = await (await call(`${ws.read}/files/queue.md`)).text()
    expect(view).toContain(`#${ws.task} waiting for #${fix}`)
    expect(view).toContain(`#${next} waiting for #${ws.task}, #${fix}`)
    expect(await problemCode(await claim(ws.append, ws.task, 'a'))).toBe('task_waiting')
    // The file as it stood before then has nothing waiting for the new task.
    const then = await (await call(`${ws.read}/files/queue.md?at=${before.head.seq}`)).text()
    expect(then).not.toContain(`#${fix}`)

    // Whoever already holds one can renew it, and can say it's stuck, but then nobody can take it.
    expect((await post('claim', { ref: held, token })).status).toBe(201)
    expect((await post('stuck', { ref: held, token, body: 'The chart is broken.' })).status).toBe(
      201,
    )
    expect(await problemCode(await claim(ws.append, held, 'a'))).toBe('task_waiting')

    const fixing = await claimed(ws.append, fix, 'codex@ci')
    const done = await post('response', { ref: fix, body: 'Fixed.', token: fixing.token })
    expect(done.status).toBe(201)
    await claimed(ws.append, held, 'a')
    await claimed(ws.append, ws.task, 'b')
    expect(await problemCode(await claim(ws.append, next, 'c'))).toBe('task_waiting')
  })

  test('no task can end up waiting for itself', async () => {
    const ws = await withQueue()
    const add = async (body: string) =>
      append(ws.append, { path: 'queue.md', type: 'task', author: 'a', body })
    const seq = async (body: string) => zAppendResult.parse(await json(await add(body))).entry.seq
    const second = await seq(`Second.\nNeeds #${ws.task}`)
    const third = await seq(`Third.\nNeeds #${second}`)
    const loop = await add(`Loop.\nNeeds #${third}\nBlocks #${ws.task}`)
    expect(loop.status).toBe(422)
    expect(await json(loop)).toMatchObject({
      code: 'invalid_request',
      detail: `This task can't block #${ws.task}, because it would have to wait for #${ws.task} itself.`,
    })
    // It left nothing behind, and a task can go between two others.
    await seq(`Between.\nNeeds #${ws.task}\nBlocks #${second}`)
    await claimed(ws.append, ws.task, 'a')
    expect(await problemCode(await add('No such task.\nBlocks #999'))).toBe('invalid_ref')
  })

  test('a task waits for a limited number of others, however they were named', async () => {
    const ws = await withQueue()
    const block = () =>
      append(ws.append, {
        path: 'queue.md',
        type: 'task',
        author: 'a',
        body: `First.\nBlocks #${ws.task}`,
      })
    for (let i = 0; i < LIMITS.needs; i++) {
      // oxlint-disable-next-line no-await-in-loop -- the log keeps the order
      expect((await block()).status).toBe(201)
    }
    expect(await problemCode(await block())).toBe('invalid_request')
  })

  test('a ref must be a task in the same file', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'other.md', 'Other\n')
    const comment = zAppendResult.parse(
      await json(
        await append(ws.append, { path: 'queue.md', type: 'comment', author: 'a', body: 'hi' }),
      ),
    )
    expect(await problemCode(await claim(ws.append, comment.entry.seq, 'a'))).toBe('invalid_ref')
    expect(await problemCode(await claim(ws.append, 999, 'a'))).toBe('invalid_ref')
    const elsewhere = append(ws.append, { path: 'other.md', type: 'claim', author: 'a', ref: 2 })
    expect(await problemCode(await elsewhere)).toBe('invalid_ref')
  })
})

describe('claimed tasks that may change the same files', () => {
  test('are named in the reply to a claim or a renewal, for as long as both are held', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'docs.md', 'Docs')
    const mine = await changing(ws.append, 'docs/*, api/orders.ts')
    const theirs = await changing(ws.append, 'docs/guide.md', 'docs.md')
    await claimed(ws.append, await changing(ws.append, 'api/login.ts'), 'pi@ci')
    const first = await appended(claim(ws.append, mine, 'codex@ci'))
    // Nobody holds the other one yet, so the reply is what it always was.
    expect(Object.keys(first)).toEqual(['entry', 'lease'])

    const take = { path: 'docs.md', type: 'claim', ref: theirs, author: 'claude@laptop' }
    const second = await posted(ws.append, take)
    expect(second.overlaps).toEqual([{ seq: mine, path: 'queue.md', holder: 'codex@ci' }])
    const renew = async () =>
      (await appended(claim(ws.append, mine, 'codex@ci', first.lease?.token))).overlaps
    const both = [{ seq: theirs, path: 'docs.md', holder: 'claude@laptop' }]
    expect(await renew()).toEqual(both)

    const token = second.lease?.token
    await posted(ws.append, { ...take, type: 'stuck', token, body: 'Help.' })
    expect(await renew()).toBeUndefined()
    await posted(ws.append, take)
    expect(await renew()).toEqual(both)
    await age(ws.id, 6)
    await renew()
    await age(ws.id, 6)
    // The renewal kept this claim, and the other one ran out.
    expect(await renew()).toBeUndefined()

    // A claim outlasts its file.
    await posted(ws.append, take)
    const file = await call(`${ws.read}/files/docs.md`)
    const headers = { 'If-Match': file.headers.get('ETag') ?? '' }
    await call(`${ws.write}/files/docs.md`, { method: 'DELETE', headers })
    expect(await renew()).toBeUndefined()
  })

  test('are not mentioned to a link that cannot see them', async () => {
    const ws = await withQueue()
    await writeFile(ws.write, 'api/queue.md', 'API')
    const linkFor = async (limit: Record<string, unknown>) => {
      const made = await call(`${ws.write}/links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'a', ...limit }),
      })
      return new URL(zCreateLinkResult.parse(await json(made)).url).pathname
    }
    const folder = await linkFor({ folder: 'api' })
    await claimed(ws.append, await changing(ws.append, 'docs/*'), 'codex@ci')
    const take = { path: 'api/queue.md', type: 'claim' }
    const inside = await changing(folder, '*', 'api/queue.md')
    const alone = await posted(folder, { ...take, ref: inside })
    expect(alone).not.toHaveProperty('overlaps')
    const near = await changing(folder, 'docs/a.md', 'api/queue.md')
    const { overlaps } = await posted(folder, { ...take, ref: near })
    expect(overlaps?.map(({ seq }) => seq)).toEqual([inside])

    // A link to one task hears of none, even in its own file, whether it claims or renews.
    const ref = await changing(ws.append, 'docs/a.md', 'api/queue.md')
    const single = await linkFor({ task: ref })
    const first = await posted(single, { ...take, ref })
    const token = first.lease?.token
    const renewed = await posted(single, { ...take, ref, token })
    expect([first, renewed].map((reply) => Object.keys(reply))).toEqual([
      ['entry', 'lease'],
      ['entry', 'lease'],
    ])
  })
})

describe('a level and labels', () => {
  test('order every list the same, with what is for later apart', async () => {
    const ws = await withQueue()
    const second = await addTask(ws, 'Second')
    const third = await addTask(ws, 'Third')
    const plain = await jsonOf(ws.read)
    expect(plain.tasks.some((task) => 'level' in task || 'labels' in task)).toBe(false)

    await mark(ws.write, ws.task, { level: 'later' })
    await mark(ws.write, third, { level: 'first', labels: ['cloud', 'CI'] })
    expect((await jsonOf(ws.read)).tasks).toMatchObject([
      { seq: third, level: 'first', labels: ['cloud', 'CI'] },
      { seq: second },
      { seq: ws.task, level: 'later' },
    ])
    expect(await nowOf(ws.read)).toBe(`- \`queue.md\`, version 1: 2 open, 1 later
  - #${third} open, first [cloud, CI]: Third
  - #${second} open: Second
  - For later, so don't take these or wait for them:
    - #${ws.task} later: Upgrade CI to Node 22.
`)
    const text = await textOf(ws.read)
    const at = [`#${third} open, first`, `#${second} open`, 'For later', `#${ws.task} later`]
    expect(at.map((line) => text.indexOf(line))).toEqual(
      at.map((line) => text.indexOf(line)).toSorted((a, b) => a - b),
    )
    expect(text).not.toContain(`#${ws.task} open`)
    // The marks are in the log, which still verifies, and an older version has none.
    const { entries, head } = zLogPage.parse(await json(await call(`${ws.read}/log`)))
    expect(await verifyChain(entries)).toEqual({ ok: true, head: head.hash })
    expect((await jsonOf(ws.read, `?at=${third}`)).tasks).toEqual(plain.tasks)
  })

  test('can be set by a write link alone, in its own folder', async () => {
    const ws = await withQueue()
    for (const link of [ws.read, ws.append, '/w/wk_AAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAA']) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time says which was let through
      expect([link, (await mark(link, ws.task, { level: 'first' })).status]).toEqual([link, 404])
    }
    const made = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'w', folder: 'api' }),
    })
    const folder = new URL(zCreateLinkResult.parse(await json(made)).url).pathname
    expect((await mark(folder, ws.task, { level: 'first' })).status).toBe(404)
    await writeFile(folder, 'api/queue.md', 'Brief')
    const own = await append(folder, { ...note, ...work, path: 'api/queue.md' }).then(seqOf)
    expect((await mark(folder, own, { path: 'api/queue.md', level: 'first' })).status).toBe(201)
    expect(await viewOf(ws)).not.toHaveProperty('level')
  })

  test('change on their own at any time until the task is finished, and leave its claim alone', async () => {
    const ws = await withQueue()
    const { token } = zAppendResult.parse(
      await json(await append(ws.append, { ...note, type: 'claim', ref: ws.task, minutes: 60 })),
    ).lease ?? { token: '' }
    const before = await viewOf(ws)
    await mark(ws.write, ws.task, { level: 'first' })
    await mark(ws.write, ws.task, { labels: ['cloud'] })
    expect(await viewOf(ws)).toEqual({ ...before, level: 'first', labels: ['cloud'] })
    await mark(ws.write, ws.task, { level: 'normal' })
    await mark(ws.write, ws.task, { labels: ['browser'] })
    expect(await viewOf(ws)).toEqual({ ...before, labels: ['browser'] })
    await mark(ws.write, ws.task, { labels: [] })
    expect(await viewOf(ws)).toEqual(before)
    expect(await problemCode(await mark(ws.write, ws.task, {}))).toBe('invalid_request')

    // Freeing the task leaves its level, and a mark after that doesn't let the old token back in.
    await mark(ws.write, ws.task, { level: 'first' })
    await append(ws.write, { ...note, type: 'lapse', ref: ws.task, body: 'It stopped' })
    await mark(ws.write, ws.task, { labels: ['cloud'] })
    expect(await viewOf(ws)).toMatchObject({ status: 'open', level: 'first', labels: ['cloud'] })
    const back = await claim(ws.append, ws.task, 'codex@ci', token)
    expect([back.status, await problemCode(back)]).toEqual([409, 'not_claimed'])

    await append(ws.append, { ...note, type: 'response', ref: ws.task, body: 'Done' })
    const late = await mark(ws.write, ws.task, { level: 'later' })
    expect([late.status, await problemCode(late)]).toEqual([409, 'task_closed'])
  })

  test('are set once by a retried request', async () => {
    const ws = await withQueue()
    const first = await json(await mark(ws.write, ws.task, { level: 'first' }, 'm-1'))
    await mark(ws.write, ws.task, { level: 'later' })
    expect(await json(await mark(ws.write, ws.task, { level: 'first' }, 'm-1'))).toEqual(first)
    expect(await viewOf(ws)).toMatchObject({ level: 'later' })
  })

  test('narrow the lists and counts to one label, in any case', async () => {
    const ws = await withQueue()
    const cloud = await addTask(ws, 'In the cloud')
    await append(ws.append, { ...note, type: 'comment', ref: ws.task, body: 'About the other' })
    await mark(ws.write, cloud, { labels: ['Cloud'] })
    await mark(ws.write, ws.task, { labels: ['cloudy'] })
    const { tasks, entries } = await jsonOf(ws.read, '?label=cloud')
    expect(tasks.map(({ seq }) => seq)).toEqual([cloud])
    // What was said about the whole file stays.
    expect(entries.map(({ ref }) => ref)).toEqual([null])
    expect(await nowOf(ws.read, '?label=cloud')).toBe(
      `- \`queue.md\`, version 1: 1 open\n  - #${cloud} open [Cloud]: In the cloud\n`,
    )
    // The finished ones count too, by the label they had.
    const other = await addTask(ws, 'In the cloud as well')
    await mark(ws.write, other, { labels: ['cloud'] })
    await append(ws.append, { ...note, type: 'cancel', ref: ws.task })
    await append(ws.append, { ...note, type: 'response', ref: other, body: 'Done' })
    expect(await nowOf(ws.read, '?label=cloud')).toContain('version 1: 1 open, 1 done\n')
    expect((await jsonOf(ws.read, '?label=cloud')).tasks).toMatchObject([
      { seq: cloud, status: 'open' },
      { seq: other, status: 'done' },
    ])
    expect((await call(`${ws.read}?label=two%20words`)).status).toBe(400)
  })
})

describe('idempotency', () => {
  test('a retried append is applied once and replays the first response', async () => {
    const ws = await withQueue()
    const entry = { path: 'queue.md', type: 'comment', author: 'codex@ci', body: 'Started' }
    const first = await append(ws.append, entry, 'retry-1')
    const second = await append(ws.append, entry, 'retry-1')
    expect(second.status).toBe(201)
    expect(second.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await json(second)).toEqual(await json(first))
    const page = zLogPage.parse(await json(await call(`${ws.read}/log`)))
    expect(page.head.seq).toBe(3)
  })

  test('a retried claim replays its whole reply, whatever has happened since', async () => {
    const ws = await withQueue()
    const task = { path: 'queue.md', author: 'codex@ci', body: 'Work.\nChanges: a.ts' }
    const other = await seqOf(await append(ws.append, { ...task, type: 'task' }))
    const ref = await seqOf(await append(ws.append, { ...task, type: 'task' }))
    await claim(ws.append, other, 'claude@laptop')
    const request = { path: 'queue.md', type: 'claim', author: 'codex@ci', ref }
    const first = await json(await append(ws.append, request, 'claim-1'))
    expect(first).toHaveProperty('overlaps')
    await append(ws.append, { ...note, type: 'cancel', ref: other })
    const retry = await append(ws.append, request, 'claim-1')
    expect(retry.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await json(retry)).toEqual(first)
  })

  test('an answer saved whole, before answers were kept compact, still replays', async () => {
    const ws = await withQueue()
    const request = { path: 'queue.md', type: 'claim', author: 'codex@ci', ref: ws.task }
    const first = await json(await append(ws.append, request, 'claim-1'))
    // Takes the workspace back to the schema that saved the whole response.
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (instance, state) => {
      state.storage.sql.exec(`UPDATE idempotency SET response = ?`, JSON.stringify(first))
    })
    await rollBack(ws.id, 3)
    const retry = await append(ws.append, request, 'claim-1')
    expect(retry.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await json(retry)).toEqual(first)
  })

  test('keys belong to the link that sent them', async () => {
    const ws = await withQueue()
    const other = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'a' }),
    })
    const second = new URL(zCreateLinkResult.parse(await json(other)).url).pathname
    const entry = { path: 'queue.md', type: 'comment', author: 'a', body: 'Same words' }
    const first = await append(ws.append, entry, 'shared-key')
    const again = await append(second, entry, 'shared-key')
    expect(again.headers.get('Idempotent-Replayed')).toBeNull()
    expect(await seqOf(again)).toBe((await seqOf(first)) + 1)
  })

  test('reusing a key for a different request is refused', async () => {
    const ws = await withQueue()
    await append(ws.append, { path: 'queue.md', type: 'comment', author: 'a', body: 'one' }, 'k')
    const reused = await append(
      ws.append,
      { path: 'queue.md', type: 'comment', author: 'a', body: 'two' },
      'k',
    )
    expect(reused.status).toBe(422)
    expect(await problemCode(reused)).toBe('idempotency_key_reused')
  })
})

describe('invalid requests', () => {
  test('with a field the contract does not name are refused, not trimmed', async () => {
    const ws = await withQueue()
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'hi', seq: 999 }
    expect((await append(ws.append, comment)).status).toBe(400)
    const create = await call('/workspaces', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'x', extra: 1 }),
    })
    expect(create.status).toBe(400)
  })

  test('to the create path with another method are told that only POST works', async () => {
    for (const method of ['GET', 'PUT', 'DELETE']) {
      // oxlint-disable-next-line no-await-in-loop -- one method after another
      const response = await call('/workspaces', { method })
      expect(response.status).toBe(405)
      expect(response.headers.get('Allow')).toBe('POST')
      // oxlint-disable-next-line no-await-in-loop -- one method after another
      expect(zProblem.parse(await json(response)).code).toBe('method_not_allowed')
    }
  })

  test('get a problem that says what is wrong', async () => {
    const ws = await withQueue()
    const missing = await append(ws.append, { path: 'queue.md', type: 'claim', author: 'a' })
    expect(missing.status).toBe(400)
    expect(missing.headers.get('Content-Type')).toBe('application/problem+json')
    const big = await append(ws.append, {
      path: 'queue.md',
      type: 'comment',
      author: 'a',
      body: 'x'.repeat(16_385),
    })
    expect(big.status).toBe(413)
    expect(zProblem.parse(await json(big)).detail).toBe('The limit is 16384 characters.')
    const file = await call(`${ws.write}/files/big.md`, {
      method: 'PUT',
      headers: { 'If-None-Match': '*' },
      body: 'x'.repeat(262_145),
    })
    expect(file.status).toBe(413)
  })
})
