import {
  deriveTasks,
  type Entry,
  FILE_VIEW_LIMITS,
  isUnfinished,
  type TaskSource,
  titleOf,
  unsaid,
  zAppendResult,
  zCreateLinkResult,
  zFileView,
  zLogPage,
  zProblem,
  zSearchResults,
  zTaskThread,
  zWorkspace,
} from '@mdplane/contract'
import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, test } from 'vitest'
import { clientAddress } from '../src/http.ts'
import { hashSecret } from '../src/keys.ts'
import { LIMITS, type Workspace } from '../src/workspace.ts'
import {
  append,
  call,
  createWorkspace,
  json,
  rollBack,
  sleep,
  withVars,
  writeFile,
} from './helpers.ts'

const problemOf = async (response: Response) => zProblem.parse(await json(response))

const madeUpKey = (i: number) => `wk_AAAAAAAAAAAA.${String(i).padStart(32, 'B')}`

// Each request from a different address in one /64.
const createFromSubnet = (i: number) =>
  call('/workspaces', {
    method: 'POST',
    headers: { 'CF-Connecting-IP': `2001:db8:77:1::${i.toString(16)}` },
  })

// The local limiter counts in windows that start on the minute, and a burst that crosses into a
// new window starts counting again. So each burst starts with time to spare in its window.
async function earlyInWindow() {
  const left = 60_000 - (Date.now() % 60_000)
  if (left < 10_000) await sleep(left + 100)
}

describe('the limit per address', () => {
  test('counts every keyed request, whatever secret it makes up', { timeout: 20_000 }, async () => {
    await earlyInWindow()
    const from = { 'CF-Connecting-IP': '203.0.113.7' }
    const responses = await Promise.all(
      Array.from({ length: 600 }, (_, i) => call(`/r/${madeUpKey(i)}`, { headers: from })),
    )
    expect(responses.every((r) => r.status === 404)).toBe(true)
    const limited = await call(`/r/${madeUpKey(600)}`, { headers: from })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('Retry-After')).toBe('60')
    // Another address is still answered.
    expect((await call(`/r/${madeUpKey(601)}`)).status).toBe(404)
  })

  test('counts an IPv6 /64 as one address', () => {
    expect(clientAddress('2001:db8:1:2:aaaa::1')).toBe(
      clientAddress('2001:DB8:1:2:bbbb:cccc:dddd:eeee'),
    )
    expect(clientAddress('2001:db8:1:2::')).toBe('2001:0db8:0001:0002::/64')
    expect(clientAddress('2001:db8:1:3::1')).not.toBe(clientAddress('2001:db8:1:2::1'))
    expect(clientAddress('::1')).toBe('0000:0000:0000:0000::/64')
    expect(clientAddress('192.0.2.1')).toBe('192.0.2.1')
  })

  test(
    'applies to creating workspaces, so rotating within a /64 gets nowhere',
    {
      timeout: 20_000,
    },
    async () => {
      await earlyInWindow()
      for (let i = 1; i <= 10; i++) {
        // oxlint-disable-next-line no-await-in-loop -- the limit counts requests in order
        expect((await createFromSubnet(i)).status).toBe(201)
      }
      const limited = await createFromSubnet(11)
      expect(limited.status).toBe(429)
      expect(limited.headers.get('Retry-After')).toBe('60')
    },
  )
})

describe('creating workspaces', () => {
  test('can be switched off, while existing links keep working', async () => {
    const ws = await createWorkspace()
    await withVars({ CREATE_ENABLED: 'false' }, async () => {
      const refused = await call('/workspaces', { method: 'POST' })
      expect(refused.status).toBe(503)
      expect(await problemOf(refused)).toMatchObject({ code: 'creation_paused' })
      expect((await call(ws.read)).status).toBe(200)
    })
    expect((await call('/workspaces', { method: 'POST' })).status).toBe(201)
  })

  test('stops for the day at the daily limit, across every address', async () => {
    const today = new Date().toISOString().slice(0, 10)
    const made = await runInDurableObject(env.QUOTA.getByName('creates'), (_, state) => {
      const [row] = state.storage.sql
        .exec<{ count: number }>(`SELECT count FROM creates WHERE day = ?`, today)
        .toArray()
      return row?.count ?? 0
    })
    await withVars({ CREATE_DAILY_LIMIT: String(made + 2) }, async () => {
      expect((await call('/workspaces', { method: 'POST' })).status).toBe(201)
      expect((await call('/workspaces', { method: 'POST' })).status).toBe(201)
      const refused = await call('/workspaces', { method: 'POST' })
      expect(refused.status).toBe(503)
      expect(await problemOf(refused)).toMatchObject({ code: 'creation_paused' })
      const wait = Number(refused.headers.get('Retry-After'))
      expect(wait).toBeGreaterThan(0)
      expect(wait).toBeLessThanOrEqual(86_400)
    })
  })

  test('the count starts again each day', async () => {
    const quota = env.QUOTA.getByName('test')
    expect(await quota.take('2026-11-01', 1)).toBe(true)
    expect(await quota.take('2026-11-01', 1)).toBe(false)
    expect(await quota.take('2026-11-02', 1)).toBe(true)
  })
})

const BUDGET = 40_000

describe('the size of a workspace', () => {
  // Dozens of agents add up to 570 entries an hour, of about 320 bytes each.
  test('leaves room for 72 hours of a busy job', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) => {
      state.storage.sql.exec(
        `INSERT INTO entries SELECT ?, at, path, 'comment', author, NULL, 'Last.', NULL, NULL, prev, hash
         FROM entries WHERE seq = 1`,
        72 * 570,
      )
      state.storage.sql.exec(`UPDATE meta SET bytes = ?`, 72 * 570 * 320)
    })
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'Still going.' }
    expect((await append(ws.append, comment)).status).toBe(201)
  })
})

describe('the text budget', () => {
  test('refuses an entry that would take a workspace over it', async () => {
    await withVars({ WORKSPACE_MAX_BYTES: String(BUDGET) }, async () => {
      const ws = await createWorkspace()
      expect((await writeFile(ws.write, 'queue.md', 'Brief\n')).status).toBe(201)
      // Two bytes a character, so each comment is 30,000 bytes against the budget.
      const comment = { path: 'queue.md', type: 'comment', author: 'a', body: 'é'.repeat(15_000) }
      expect((await append(ws.append, comment)).status).toBe(201)
      const refused = await append(ws.append, comment)
      expect(refused.status).toBe(409)
      expect(await problemOf(refused)).toMatchObject({ code: 'workspace_full' })
      // What still fits is accepted.
      const small = { path: 'queue.md', type: 'comment', author: 'a', body: 'Still here.' }
      expect((await append(ws.append, small)).status).toBe(201)
    })
  })

  test('counts every distinct version of a body once', async () => {
    await withVars({ WORKSPACE_MAX_BYTES: String(BUDGET) }, async () => {
      const ws = await createWorkspace()
      const [one, two] = ['1'.repeat(15_000), '2'.repeat(15_000)]
      const first = await writeFile(ws.write, 'brief.md', one)
      const second = await writeFile(ws.write, 'brief.md', two, first.headers.get('ETag') ?? '')
      // Going back to the first version adds nothing to store.
      const third = await writeFile(ws.write, 'brief.md', one, second.headers.get('ETag') ?? '')
      expect(third.status).toBe(200)
      const refused = await writeFile(
        ws.write,
        'brief.md',
        '3'.repeat(15_000),
        third.headers.get('ETag') ?? '',
      )
      expect(refused.status).toBe(409)
      expect(await problemOf(refused)).toMatchObject({ code: 'workspace_full' })
    })
  })

  test('covers workspaces made before the budget, once they are next used', async () => {
    await withVars({ WORKSPACE_MAX_BYTES: String(BUDGET) }, async () => {
      const ws = await createWorkspace()
      await writeFile(ws.write, 'brief.md', 'x'.repeat(30_000))
      // Takes the workspace back to the schema it had before any migration.
      await rollBack(ws.id, 0)
      const big = { path: 'brief.md', type: 'comment', author: 'a', body: 'y'.repeat(15_000) }
      expect((await append(ws.append, big)).status).toBe(409)
    })
  })

  test('is not outgrown by the answers saved for retries', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    // JSON escapes each character as six, so a copy of the response would be about 60 KB.
    const body = '\u0001'.repeat(10_000)
    const comment = { path: 'queue.md', type: 'comment', author: 'a', body }
    expect((await append(ws.append, comment, 'retry-1')).status).toBe(201)
    const saved = await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, state) =>
      state.storage.sql
        .exec<{ bytes: number }>(`SELECT octet_length(response) AS bytes FROM idempotency`)
        .one(),
    )
    expect(saved.bytes).toBeLessThan(200)
  })
})

describe('waiting on a workspace', () => {
  test(`takes at most ${LIMITS.polls} long polls at once`, async () => {
    const ws = await createWorkspace()
    const poll = () => call(`${ws.read}/log?after=0`, { headers: { Prefer: 'wait=10' } })
    // The object takes requests one at a time, so whichever arrives last is the one refused.
    const polls = Array.from({ length: LIMITS.polls + 1 }, poll)
    const refused = await Promise.race(
      polls.map(async (p) => p.then((r) => (r.status === 429 ? r : new Promise<never>(() => {})))),
    )
    expect(refused.headers.get('Retry-After')).toBe('10')
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const statuses = (await Promise.all(polls)).map((r) => r.status)
    expect(statuses.toSorted((a, b) => a - b)).toEqual([
      ...Array.from({ length: LIMITS.polls }, () => 200),
      429,
    ])
    // Each one that answered has stopped waiting, so another can.
    const next = await call(`${ws.read}/log?after=1`, { headers: { Prefer: 'wait=1' } })
    expect(next.status).toBe(200)
  })

  test('a poll the Worker lost gives up its place when its wait is up', async () => {
    const ws = await createWorkspace()
    const headers = {
      Upgrade: 'websocket',
      'x-mdplane-tier': 'r',
      'x-mdplane-secret-hash': await hashSecret(ws.read.split('.')[1] ?? ''),
    }
    // Polls asked for the way the Worker asks, but never closed, as if their requests were lost.
    const stub = env.WORKSPACES.getByName(ws.id)
    const lost = await Promise.all(
      Array.from({ length: LIMITS.polls }, () =>
        stub.fetch('https://workspace/wait?after=0&limit=100&wait=0', { headers }),
      ),
    )
    for (const response of lost) response.webSocket?.accept()
    const poll = () => call(`${ws.read}/log?after=0`, { headers: { Prefer: 'wait=1' } })
    expect((await poll()).status).toBe(429)
    await sleep(2500)
    expect((await poll()).status).toBe(200)
  })

  test(`takes at most ${LIMITS.sockets} live connections at once`, async () => {
    const ws = await createWorkspace()
    const connect = () => call(`${ws.read}/live`, { headers: { Upgrade: 'websocket' } })
    const opened = await Promise.all(Array.from({ length: LIMITS.sockets }, connect))
    expect(opened.every((r) => r.status === 101)).toBe(true)
    const sockets = opened.flatMap((r) => (r.webSocket ? [r.webSocket] : []))
    for (const socket of sockets) socket.accept()
    const refused = await connect()
    expect(refused.status).toBe(429)
    expect(await problemOf(refused)).toMatchObject({ code: 'rate_limited' })
    for (const socket of sockets) socket.close()
  })
})

const viewOf = async (link: string) => {
  const headers = { Accept: 'application/json' }
  return zFileView.parse(await json(await call(`${link}/files/queue.md`, { headers })))
}

const entriesOf = async (link: string) =>
  zLogPage
    .parse(await json(await call(`${link}/log`)))
    .entries.filter((item): item is Entry => !('redacted' in item))

// Says how many rows SQLite reads for whatever a workspace is made to do.
function countRows(workspace: Workspace, { storage: { sql } }: DurableObjectState) {
  const cursors: SqlStorageCursor<Record<string, SqlStorageValue>>[] = []
  const exec: typeof sql.exec = (query, ...values) => {
    const cursor = sql.exec<never>(query, ...values)
    cursors.push(cursor)
    return cursor
  }
  Reflect.set(workspace, 'sql', { exec })
  return (work: () => unknown) => {
    cursors.length = 0
    work()
    return cursors.reduce((sum, cursor) => sum + cursor.rowsRead, 0)
  }
}

describe('reading a busy file', () => {
  test('shows its oldest open tasks, and says where the rest is', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await Promise.all(
      Array.from({ length: 102 }, (_, i) =>
        append(ws.append, { path: 'queue.md', type: 'task', author: 'a', body: `Task ${i}` }),
      ),
    )
    for (const ref of [2, 3]) {
      // oxlint-disable-next-line no-await-in-loop -- the cancels land after the tasks, in order
      await append(ws.append, { path: 'queue.md', type: 'cancel', author: 'a', ref })
    }
    const read = (accept: string) =>
      call(`${ws.read}/files/queue.md`, { headers: { Accept: accept } })
    const view = zFileView.parse(await json(await read('application/json')))
    // 102 tasks, #2 to #103. The view says how two of them ended however many are open, because its
    // log doesn't, and the oldest 98 of the others fit.
    expect(view.tasks.map((task) => task.seq)).toEqual(Array.from({ length: 100 }, (_, i) => i + 2))
    expect(view.tasks.map((task) => task.status).slice(0, 3)).toEqual([
      'cancelled',
      'cancelled',
      'open',
    ])
    // The write is all there is to say besides the tasks.
    expect(view.entries.map((e) => e.seq)).toEqual([1])
    expect(view.omitted).toEqual({ tasks: 2, entries: false })
    expect(view.since).toBe(0)

    const text = await (await read('text/markdown')).text()
    expect(text).toContain('2 more tasks aren’t shown.')
    expect(text).toContain('`GET $URL/log?path=queue.md&after=0` reads the whole log')
  })

  test('gives a finished task one line, and only the ones finished last', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const add = async (entry: Record<string, unknown>) =>
      zAppendResult.parse(
        await json(await append(ws.append, { path: 'queue.md', author: 'a', ...entry })),
      )
    // One more than there's room for, #2 to #22. The one that was added first is finished last.
    const count = FILE_VIEW_LIMITS.finished + 1
    const [first = 0, second = 0, ...others] = Array.from({ length: count }, (_, i) => i + 2)
    // oxlint-disable no-await-in-loop -- the entries have to land in this order
    for (const seq of [first, second, ...others]) {
      await add({ type: 'task', body: `Task ${seq}\n\nWhat it takes` })
    }
    for (const ref of [second, ...others]) {
      const { lease } = await add({ type: 'claim', ref })
      await add({ type: 'comment', ref, body: 'On the way' })
      await add({ type: 'response', ref, body: `\nResult ${ref} \n\nHow`, token: lease?.token })
    }
    // oxlint-enable no-await-in-loop
    await add({ type: 'cancel', ref: first, body: 'DO NOT DEPLOY' })
    const last = await add({ type: 'comment', ref: second, body: 'That no longer holds' })

    const view = await viewOf(ws.read)
    expect(view.tasks.map((task) => [task.seq, task.result])).toEqual([
      [first, 'DO NOT DEPLOY'],
      ...others.map((seq) => [seq, `Result ${seq}`]),
    ])
    expect(view.omitted).toEqual({ tasks: 1, entries: false })
    // What was said on the way to a result is left out, and what was said since is not.
    expect(view.entries.map((entry) => entry.seq)).toEqual([1, last.entry.seq])

    const text = await (await call(`${ws.read}/files/queue.md`)).text()
    expect(text).toContain('Every task is finished.')
    expect(text).toContain(`- #${first} cancelled: Task ${first} → DO NOT DEPLOY\n`)
    expect(text).toContain(`- #${others[0]} done: Task ${others[0]} → Result ${others[0]}\n`)
    expect(text).not.toMatch(/What it takes|On the way|How/)

    // It isn't in the list, so on a busy day it makes room.
    await Promise.all(
      Array.from({ length: FILE_VIEW_LIMITS.entries }, () => add({ type: 'comment', body: 'Ok' })),
    )
    const busy = (await viewOf(ws.read)).entries.map((entry) => entry.seq)
    expect(busy).toHaveLength(FILE_VIEW_LIMITS.entries)
    expect(busy).not.toContain(last.entry.seq)
  })

  test('leaves out a claim only when it says nothing, as the landing page does', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const about = { path: 'queue.md', author: 'codex@ci', ref: 2 }
    await append(ws.append, { path: 'queue.md', type: 'task', author: 'a', body: 'Move it' })
    await append(ws.append, { ...about, type: 'comment', body: 'Leave the links alone' })
    const { lease } = zAppendResult.parse(
      await json(await append(ws.append, { ...about, type: 'claim' })),
    )
    const { token } = lease ?? {}
    await append(ws.append, { ...about, type: 'stuck', body: 'Where to?', token })
    await append(ws.append, { ...about, type: 'answer', body: 'Left' })
    await append(ws.append, { ...about, type: 'claim', body: 'On a branch of my own' })
    const said = [3, 5, 6, 7]
    expect((await viewOf(ws.read)).entries.map(({ seq }) => seq)).toEqual([1, ...said])
    const headers = { Accept: 'application/json' }
    const thread = zTaskThread.parse(await json(await call(`${ws.read}/tasks/2`, { headers })))
    expect(thread.entries.map(({ seq }) => seq)).toEqual(said)
    expect(unsaid(await entriesOf(ws.read)).map(({ seq }) => seq)).toEqual([1, ...said])

    // With the task over, only what comes after its end is news.
    await append(ws.append, { ...about, type: 'cancel', body: 'No need' })
    await append(ws.append, { ...about, type: 'comment', body: 'It moved by itself' })
    expect((await viewOf(ws.read)).entries.map(({ seq }) => seq)).toEqual([1, 9])
    expect(unsaid(await entriesOf(ws.read)).map(({ seq }) => seq)).toEqual([1, 9])
  })

  test('keeps its tasks and entries within a byte budget', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    // Two bytes a character, so counting characters would fit twice as many.
    const body = 'é'.repeat(8000)
    for (const type of ['task', 'comment']) {
      // oxlint-disable-next-line no-await-in-loop -- the comments come after the tasks
      await Promise.all(
        Array.from({ length: 10 }, () =>
          append(ws.append, { path: 'queue.md', type, author: 'a', body }),
        ),
      )
    }
    await append(ws.append, { path: 'queue.md', type: 'cancel', author: 'a', ref: 11 })
    const view = await viewOf(ws.read)
    // 16,000 bytes each: eight fit in 128 KiB. A finished task takes no room from the open ones.
    expect(view.tasks.map((task) => task.seq)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 11])
    expect(view.entries.map((entry) => entry.seq)).toEqual([14, 15, 16, 17, 18, 19, 20, 21])
    expect(view.omitted).toEqual({ tasks: 1, entries: true })
    expect(FILE_VIEW_LIMITS.bytes).toBe(131_072)
  })

  test('says that it leaves out entries only when it does, and where they are', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const about = { path: 'queue.md', author: 'a' }
    await append(ws.append, { ...about, type: 'task', body: 'Move it' })
    const talk = (times: number) =>
      Promise.all(
        Array.from({ length: times }, () =>
          append(ws.append, { ...about, type: 'comment', ref: 2, body: 'Ok' }),
        ),
      )
    const read = (of: string, accept: string) =>
      call(`${ws.read}/${of}`, { headers: { Accept: accept } })
    const views = async () => {
      const [file, task] = ['files/queue.md', 'tasks/2']
      return {
        file: zFileView.parse(await json(await read(file, 'application/json'))).omitted.entries,
        fileText: (await (await read(file, 'text/markdown')).text()).split('## Log')[1],
        task: zTaskThread.parse(await json(await read(task, 'application/json'))).omitted.entries,
        taskText: (await (await read(task, 'text/markdown')).text()).split('## Log')[1],
      }
    }
    // The file's own write is an entry of its view too, so that one is full first.
    await talk(FILE_VIEW_LIMITS.entries - 1)
    const full = await views()
    expect([full.file, full.task]).toEqual([false, false])
    for (const text of [full.fileText, full.taskText]) expect(text).not.toMatch(/left out|newest/)

    await talk(1)
    const over = await views()
    expect([over.file, over.task]).toEqual([true, false])
    expect(over.fileText).toContain('**Older entries are left out**')
    expect(over.fileText).toContain('`GET $URL/tasks/{seq}`')
    expect(over.fileText).toContain('`GET $URL/log?path=queue.md&after=0`')
    expect(over.taskText).not.toContain('left out')

    await talk(1)
    const both = await views()
    expect([both.file, both.task]).toEqual([true, true])
    expect(both.taskText).toContain('**Older entries about it are left out.**')
    // The first of what it left out is the first of what that reads.
    const [, rest] = /`GET \$URL(\/log\?[^`]+)`/.exec(both.taskText ?? '') ?? []
    const [oldest] = zLogPage.parse(await json(await call(`${ws.read}${rest}`))).entries
    expect(oldest).toMatchObject({ seq: 3, ref: 2 })
  })

  test('keeps the last word on each task it lists, however long another thread is', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const add = async (entry: Record<string, unknown>) =>
      zAppendResult.parse(
        await json(await append(ws.append, { path: 'queue.md', author: 'a', ...entry })),
      ).entry.seq
    const quiet = await add({ type: 'task', body: 'Quiet' })
    const over = await add({ type: 'task', body: 'Over' })
    const busy = await add({ type: 'task', body: 'Busy' })
    await add({ type: 'cancel', ref: over })
    const first = await add({ type: 'comment', ref: quiet, body: 'Use the old key' })
    const correction = await add({ type: 'comment', ref: quiet, body: 'No, use the new key' })
    const reopened = await add({ type: 'comment', ref: over, body: 'We need this after all' })
    // Eight of these fill the 128 KiB.
    const body = 'x'.repeat(16_000)
    const thread: number[] = []
    // oxlint-disable-next-line no-await-in-loop -- the order says which are the newest
    for (let i = 0; i < 10; i++) thread.push(await add({ type: 'comment', ref: busy, body }))

    const view = await viewOf(ws.read)
    expect(view.entries.map(({ seq }) => seq)).toEqual([correction, reopened, ...thread.slice(2)])
    expect(view.omitted).toEqual({ tasks: 0, entries: true })
    // What the view left out about the quiet task is with the task.
    const headers = { Accept: 'application/json' }
    const alone = zTaskThread.parse(
      await json(await call(`${ws.read}/tasks/${quiet}`, { headers })),
    )
    expect(alone.entries.map(({ seq }) => seq)).toEqual([first, correction])
  })

  // An agent reads a file before each task it takes, so a view that read its whole log would cost
  // more with every entry.
  test('reads no more rows once much more has been said in the file', async () => {
    const ws = await createWorkspace()
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace, state) => {
      const rowsRead = countRows(workspace, state)
      const about = { path: 'queue.md', author: 'a' } as const
      const talk = (times: number, ref?: number) => {
        for (let i = 0; i < times; i++) {
          workspace.append(auth, { ...about, type: 'comment', ref, body: 'Ok.' }, null)
        }
      }
      const costs = () => ({
        file: rowsRead(() => workspace.readFile(auth, 'queue.md')),
        open: rowsRead(() => workspace.readTask(auth, 2)),
        finished: rowsRead(() => workspace.readTask(auth, 3)),
      })
      workspace.writeFile(auth, 'queue.md', 'Brief', { ifMatch: undefined, ifNoneMatch: '*' })
      for (const body of ['One.', 'Two.']) {
        workspace.append(auth, { ...about, type: 'task', body }, null)
      }
      talk(1000, 3)
      workspace.append(auth, { ...about, type: 'cancel', ref: 3 }, null)
      // One more than a view shows, which is how it knows that it leaves some out.
      for (const ref of [undefined, 2, 3]) talk(FILE_VIEW_LIMITS.entries + 1, ref)
      const before = costs()
      // The last is about the file alone, so what was said about the tasks is far back.
      for (const ref of [3, 2, undefined]) talk(500, ref)
      expect(costs()).toEqual(before)
    })
  })

  test('the overview carries only what its summary of each open task needs', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    const long = { path: 'queue.md', type: 'task', author: 'a', body: 'x'.repeat(16_000) }
    await append(ws.append, long)
    await append(ws.append, long)
    await append(ws.append, { path: 'queue.md', type: 'cancel', author: 'a', ref: 3 })
    const secret = ws.read.split('.')[1] ?? ''
    const result = await env.WORKSPACES.getByName(ws.id).overview({
      tier: 'r',
      secretHash: await hashSecret(secret),
    })
    if (!result.ok) throw new Error('overview failed')
    const tasks = result.value.tasks['queue.md'] ?? []
    expect(tasks.map((task) => [task.seq, task.status])).toEqual([[2, 'open']])
    expect(tasks[0]?.body.length).toBeLessThanOrEqual(240)
  })
})

// How many steps a finished task had done isn't sent, and neither is its mark, since nothing shows them.
const tasksIn = (log: TaskSource[]) =>
  deriveTasks(log).map(({ level, labels, ...task }) => ({
    ...task,
    ...(isUnfinished(task) && { level, labels }),
    body: isUnfinished(task) ? task.body : titleOf(task.body),
    steps: isUnfinished(task) ? task.steps : task.steps.total,
  }))

describe('what a page shows before it has the log', () => {
  test('gives the same tasks and authors as the log, and only what its link can see', async () => {
    const ws = await createWorkspace()
    const { link } = zCreateLinkResult.parse(
      await json(
        await call(`${ws.write}/links`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tier: 'r', folder: 'notes' }),
        }),
      ),
    )
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace, state) => {
      type Request = Parameters<Workspace['append']>[1]
      const add = (request: Request) => {
        const result = workspace.append(auth, request, null)
        if (!result.ok) throw new Error(result.problem.detail)
        return result.value
      }
      const jobs = ['queue.md', 'notes/plan.md'].map((path) => {
        workspace.writeFile(auth, path, 'Brief', { ifMatch: undefined, ifNoneMatch: '*' })
        const task = (body: string) =>
          add({ path, type: 'task', author: `lead-${path}`, body }).entry.seq
        const [done, cancelled, stuck, claimed] = [
          task('Done\nMore about it.\n- [ ] One\n- [ ] Two'),
          task('Cancelled'),
          task('Stuck'),
          task('Claimed\n- [ ] One\n- [ ] Two'),
        ] as const
        task(`Waiting\n\nNeeds #${done}, #${claimed}`)
        for (const ref of [done, stuck]) {
          add({ path, type: 'mark', author: 'lead', ref, level: 'first', labels: ['ui'] })
        }
        const about = { path, author: `agent-${path}` } as const
        // A lease in the tests is shorter than this one may take.
        const claim = (ref: number) =>
          add({ ...about, type: 'claim', ref, minutes: 60 }).lease?.token ?? ''
        const token = claim(done)
        for (const body of ['One', 'Two']) add({ ...about, type: 'step', ref: done, token, body })
        add({ ...about, type: 'response', ref: done, token, body: 'It works.\n\nDetails.' })
        add({ ...about, type: 'cancel', ref: cancelled })
        add({ ...about, type: 'stuck', ref: stuck, token: claim(stuck), body: 'Which key?' })
        return { ...about, claimed, token: claim(claimed) }
      })
      for (let i = 0; i < 1600; i++) {
        add({ path: 'queue.md', type: 'comment', author: 'talker', body: 'Ok.' })
      }
      for (const { path, author, claimed } of jobs) {
        add({ path, type: 'comment', author, ref: claimed, body: 'Halfway.' })
      }

      const all: Entry[] = state.storage.sql
        .exec<Entry>(
          `SELECT seq, at, path, type, author, ref, body, version, content_hash AS contentHash, prev,
                  hash FROM entries ORDER BY seq`,
        )
        .toArray()
      const secret = state.storage.sql
        .exec<{ hash: string }>(`SELECT secret_hash AS hash FROM links WHERE id = ?`, link.id)
        .one().hash
      for (const [as, folder] of [
        [auth, ''],
        [{ tier: 'r', secretHash: secret } as const, 'notes/'],
      ] as const) {
        const result = workspace.now(as)
        if (!result.ok || !result.value) throw new Error('there was nothing to show')
        const { entries, finished, authors, from } = result.value
        const seen = all.filter(({ path }) => path.startsWith(folder))
        const both = [...entries, ...finished].toSorted((a, b) => a.seq - b.seq)
        expect(both.every(({ path }) => path.startsWith(folder))).toBe(true)
        expect(new Set(both.map(({ seq }) => seq)).size).toBe(both.length)
        for (const path of new Set(seen.map((entry) => entry.path))) {
          const shown = tasksIn(both.filter((entry) => entry.path === path))
          expect(shown).toEqual(tasksIn(seen.filter((entry) => entry.path === path)))
          expect(shown.map(({ status }) => status)).toEqual([
            'done',
            'cancelled',
            'stuck',
            'claimed',
            'waiting',
          ])
        }
        expect(entries.filter(({ seq }) => seq > from)).toEqual(
          seen.filter(({ seq }) => seq > from),
        )
        const posted = seen.filter(({ type }) => type !== 'write')
        expect(authors.map(({ author }) => author)).toEqual([
          ...new Set(posted.map(({ author }) => author)),
        ])
        for (const { author, at, ref } of authors) {
          expect(posted.findLast((entry) => entry.author === author)).toMatchObject({ at, ref })
        }
      }
    })
  })
})

describe('the overview', () => {
  // Each version of a file is a write entry, so the listing has to find each file's newest write
  // without a lookup per version.
  test('stays quick for a file with thousands of versions', { timeout: 30_000 }, async () => {
    const ws = await createWorkspace()
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    const comment = { path: 'status.md', type: 'comment', author: 'a', body: 'ok' } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace) => {
      const create = (path: string, body: string) =>
        workspace.writeFile(auth, path, body, { ifMatch: undefined, ifNoneMatch: '*' })
      create('status.md', 'v1')
      for (let i = 2; i <= 3000; i++) {
        workspace.writeFile(auth, 'status.md', `v${i}`, { ifMatch: '*', ifNoneMatch: undefined })
      }
      for (let i = 0; i < 3000; i++) workspace.append(auth, comment, null)
      // A deleted file is gone, and one written again after its delete is back.
      for (const path of ['gone.md', 'back.md']) {
        create(path, 'one')
        workspace.deleteFile(auth, path, '*')
      }
      create('back.md', 'two')
    })
    const started = Date.now()
    const response = await call(ws.read, { headers: { Accept: 'application/json' } })
    const took = Date.now() - started
    const { files } = zWorkspace.parse(await json(response))
    expect(files.map(({ path, version, lastSeq }) => ({ path, version, lastSeq }))).toEqual([
      { path: 'back.md', version: 2, lastSeq: 6005 },
      { path: 'status.md', version: 3000, lastSeq: 6000 },
    ])
    expect(took).toBeLessThan(250)
  })

  // A busy workspace gets hundreds of entries an hour for days, and every one of them asks where a
  // task stands.
  test('takes no longer to say where tasks stand once much has been said about them', async () => {
    const ws = await createWorkspace()
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    const about = { path: 'queue.md', author: 'codex@ci' } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace, state) => {
      const rowsRead = countRows(workspace, state)
      const costs = () => ({
        comment: rowsRead(() =>
          workspace.append(auth, { ...about, type: 'comment', ref: 2, body: 'Ok.' }, null),
        ),
        claim: rowsRead(() => workspace.append(auth, { ...about, type: 'claim', ref: 3 }, null)),
        overview: rowsRead(() => workspace.overview(auth)),
      })
      workspace.writeFile(auth, 'queue.md', 'Brief', { ifMatch: undefined, ifNoneMatch: '*' })
      for (const body of ['One.\nChanges: a.ts', 'Two.\nChanges: a.ts']) {
        workspace.append(auth, { ...about, type: 'task', body }, null)
      }
      workspace.append(auth, { ...about, type: 'claim', ref: 2 }, null)
      for (let i = 0; i < 1000; i++) {
        workspace.append(auth, { ...about, type: 'comment', ref: 2, body: 'Still at it.' }, null)
        workspace.append(auth, { ...about, type: 'comment', body: 'About nothing.' }, null)
      }
      for (const rows of Object.values(costs())) expect(rows).toBeLessThan(100)
    })
  })

  // Most tasks in a long log are finished, and a view only counts all but the last few of those.
  test('reads little more for each finished task', async () => {
    const ws = await createWorkspace()
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    const about = { path: 'queue.md', author: 'codex@ci' } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace, state) => {
      const rowsRead = countRows(workspace, state)
      const finish = (times: number) => {
        for (let i = 0; i < times; i++) {
          const task = workspace.append(auth, { ...about, type: 'task', body: '- [ ] One' }, null)
          if (!task.ok) throw new Error('append failed')
          const ref = task.value.entry.seq
          workspace.append(auth, { ...about, type: 'step', ref, body: 'One' }, null)
          workspace.append(auth, { ...about, type: 'comment', ref, body: 'Nearly there.' }, null)
          workspace.append(auth, { ...about, type: 'response', ref, body: 'Done.' }, null)
        }
      }
      const costs = () => [
        rowsRead(() => workspace.overview(auth)),
        rowsRead(() => workspace.readFile(auth, 'queue.md')),
      ]
      workspace.writeFile(auth, 'queue.md', 'Brief', { ifMatch: undefined, ifNoneMatch: '*' })
      finish(FILE_VIEW_LIMITS.finished)
      const before = costs()
      finish(100)
      // A few rows of an index each. Its own entry, its step and how it ended would take over twice that.
      for (const [i, rows] of costs().entries()) {
        expect(rows - (before[i] ?? 0)).toBeLessThan(8 * 100)
      }
    })
  })

  // JSON and the reader show no tasks, so they shouldn't pay to derive every task's status.
  test('derives no tasks when asked for none, and lists the same workspace', async () => {
    const ws = await createWorkspace()
    await writeFile(ws.write, 'queue.md', 'Brief\n')
    await append(ws.append, { path: 'queue.md', type: 'task', author: 'a', body: 'Ship it' })
    const auth = { tier: 'r', secretHash: await hashSecret(ws.read.split('.')[1] ?? '') } as const
    const stub = env.WORKSPACES.getByName(ws.id)
    const full = await stub.overview(auth)
    const bare = await stub.overview(auth, { tasks: false })
    if (!full.ok || !bare.ok) throw new Error('overview failed')
    expect(full.value.tasks['queue.md']?.map((task) => task.status)).toEqual(['open'])
    expect(bare.value).toEqual({ workspace: full.value.workspace, tasks: {}, counts: {} })
  })
})

// 40 entries of 16,000 bytes come to 640,000 bytes, more than one page carries.
async function withLongLog() {
  const ws = await createWorkspace()
  await writeFile(ws.write, 'queue.md', 'Brief\n')
  const body = 'x'.repeat(16_000)
  await Promise.all(
    Array.from({ length: 40 }, () =>
      append(ws.append, { path: 'queue.md', type: 'comment', author: 'a', body }),
    ),
  )
  return ws
}

describe('reading the log', () => {
  test('stops a page at its byte budget, and its cursor reads on with nothing missed', async () => {
    const ws = await withLongLog()
    const first = zLogPage.parse(await json(await call(`${ws.read}/log?limit=500`)))
    // The write and 32 comments fit in 512 KiB; a 33rd comment would not.
    expect(LIMITS.pageBytes).toBe(524_288)
    expect(first.entries.map((e) => e.seq)).toEqual(Array.from({ length: 33 }, (_, i) => i + 1))
    expect(first).toMatchObject({ cursor: 33, head: { seq: 41 } })
    const second = zLogPage.parse(await json(await call(`${ws.read}/log?after=33&limit=500`)))
    expect(second.entries.map((e) => e.seq)).toEqual(Array.from({ length: 8 }, (_, i) => i + 34))
    expect(second.cursor).toBe(41)
  })

  test('does not count or send the bodies a folder link sees redacted', async () => {
    const ws = await withLongLog()
    const created = await call(`${ws.write}/links`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tier: 'r', folder: 'release' }),
    })
    const { url } = zCreateLinkResult.parse(await json(created))
    const response = await call(`${new URL(url).pathname}/log?limit=500`)
    const text = await response.text()
    expect(text).not.toContain('xxxx')
    const page = zLogPage.parse(JSON.parse(text))
    expect(page.entries).toHaveLength(41)
    expect(page.entries.every((item) => 'redacted' in item)).toBe(true)
    expect(page.cursor).toBe(41)
  })
})

describe('search', () => {
  // Every other write in a long log would wait while the one before it read all of search.
  test('reads no more rows to change or delete a file once the log is longer', async () => {
    const ws = await createWorkspace()
    const auth = { tier: 'w', secretHash: await hashSecret(ws.write.split('.')[1] ?? '') } as const
    await runInDurableObject(env.WORKSPACES.getByName(ws.id), (workspace: Workspace, state) => {
      const rowsRead = countRows(workspace, state)
      const make = { ifMatch: undefined, ifNoneMatch: '*' }
      const change = { ifMatch: '*', ifNoneMatch: undefined }
      const talk = (path: string, times: number) => {
        for (let i = 0; i < times; i++) {
          workspace.append(auth, { path, type: 'comment', author: 'a', body: 'Ok.' }, null)
        }
      }
      workspace.writeFile(auth, 'busy.md', 'Brief', make)
      const costs = () => {
        workspace.writeFile(auth, 'quiet.md', 'Brief', make)
        talk('quiet.md', 3)
        return {
          change: rowsRead(() => workspace.writeFile(auth, 'quiet.md', 'Changed', change)),
          delete: rowsRead(() => workspace.deleteFile(auth, 'quiet.md', '*')),
        }
      }
      const before = costs()
      talk('busy.md', 1000)
      const after = costs()
      expect(after.change - before.change).toBeLessThan(20)
      expect(after.delete - before.delete).toBeLessThan(20)
    })
  })

  // FTS5's snippet() took over a second for each of these bodies, and the workspace answered
  // nothing else meanwhile. Ranking and cutting the snippet take a few milliseconds.
  test('stays quick over the longest bodies', async () => {
    const ws = await createWorkspace()
    const words = ['owl', 'merge', 'device', 'lantern', 'sync', 'note', 'launch']
    const body = (seed: number) =>
      Array.from({ length: 45_000 }, (_, i) => words[(i * 3 + seed) % words.length])
        .join(' ')
        .slice(0, 262_144)
    for (const i of [1, 2]) {
      // oxlint-disable-next-line no-await-in-loop -- one write at a time
      expect((await writeFile(ws.write, `long-${i}.md`, body(i))).status).toBe(201)
    }
    const started = Date.now()
    const response = await call(`${ws.read}/search?q=owl%20merge%20device&limit=50`)
    const took = Date.now() - started
    const { results } = zSearchResults.parse(await json(response))
    expect(results.map((r) => r.path).toSorted()).toEqual(['long-1.md', 'long-2.md'])
    expect(took).toBeLessThan(250)
  })
})

describe('request bodies', () => {
  test('one sent without a length is read only as far as its limit', async () => {
    let pulled = 0
    const chunk = new Uint8Array(65_536).fill(120)
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength
        if (pulled > 4_194_304) controller.close()
        else controller.enqueue(chunk)
      },
    })
    const response = await call(`/w/${madeUpKey(0)}/files/big.md`, {
      method: 'PUT',
      headers: { 'If-None-Match': '*' },
      body,
    })
    expect(response.status).toBe(413)
    // The limit is 256 KiB; reading on would have pulled all 4 MiB.
    expect(pulled).toBeLessThan(1_048_576)
  })
})

describe('links', () => {
  test('only live ones count toward the limit', async () => {
    const ws = await createWorkspace()
    const make = () =>
      call(`${ws.write}/links`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier: 'r' }),
      })
    for (let i = 0; i < LIMITS.links; i++) {
      // oxlint-disable-next-line no-await-in-loop -- each link is made, then revoked
      const { link } = zCreateLinkResult.parse(await json(await make()))
      // oxlint-disable-next-line no-await-in-loop -- each link is made, then revoked
      expect((await call(`${ws.write}/links/${link.id}`, { method: 'DELETE' })).status).toBe(204)
    }
    // The workspace's own three links, and as many more as the limit leaves.
    const made = await Promise.all(Array.from({ length: LIMITS.links - 3 }, make))
    expect(made.every((r) => r.status === 201)).toBe(true)
    const refused = await make()
    expect(refused.status).toBe(409)
    expect(await problemOf(refused)).toMatchObject({ code: 'workspace_full' })
  })
})
