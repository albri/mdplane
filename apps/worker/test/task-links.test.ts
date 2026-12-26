import {
  zAppendResult,
  zCreateLinkResult,
  zFileView,
  zLinkList,
  zLogPage,
  zProblem,
  zTaskThread,
  zWorkspace,
} from '@mdplane/contract'
import { runInDurableObject } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, test } from 'vitest'
import { LIMITS } from '../src/workspace.ts'
import { append, call, createWorkspace, expire, json, ORIGIN, sleep, writeFile } from './helpers.ts'

const MADE_UP = '/a/wk_AAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'
const me = 'claude@cloud'
const JSON_ONLY = { headers: { Accept: 'application/json' } }
const MARKDOWN = { headers: { Accept: 'text/markdown' } }

const postLink = (link: string, request: Record<string, unknown>) =>
  call(`${link}/links`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  })
async function linkFor(link: string, request: Record<string, unknown>) {
  const { link: made, url } = zCreateLinkResult.parse(await json(await postLink(link, request)))
  return { ...made, path: url.slice(ORIGIN.length) }
}

const seqOf = async (response: Response) => zAppendResult.parse(await json(response)).entry.seq
const codeOf = async (response: Response) => zProblem.parse(await json(response)).code
const logOf = async (link: string, query = '') =>
  zLogPage.parse(await json(await call(`${link}/log${query}`)))

// The whole of a reply, to compare one 404 with another.
const whole = async (response: Response) => ({
  status: response.status,
  headers: [...response.headers],
  body: await response.text(),
})

// #1 is the brief, and #5 the task that the link is to. It needs #2 in its own file and #4 in another.
async function withTaskLink(maker?: { folder: string }) {
  const ws = await createWorkspace('release')
  await writeFile(ws.write, 'api/queue.md', '# The brief\n')
  const post = (type: string, more: Record<string, unknown>) =>
    append(ws.append, { path: 'api/queue.md', type, author: 'lead@devbox', ...more })
  await post('task', { body: 'Pick a schema.\nPRIVATE details' })
  await writeFile(ws.write, 'web.md', 'PRIVATE brief\n')
  await post('task', { path: 'web.md', body: 'PRIVATE page' })
  await post('task', { body: 'Import orders.\nNeeds #2, #4\n- [ ] Migrate' })
  await post('task', { body: 'PRIVATE other task' })
  await post('comment', { ref: 6, body: 'PRIVATE remark' })
  await post('comment', { ref: 2, body: 'PRIVATE thoughts' })
  const write = maker ? (await linkFor(ws.write, { tier: 'w', ...maker })).path : ws.write
  const { path: link, id: linkId } = await linkFor(write, { tier: 'a', task: 5 })
  const finishNeeded = async () => {
    const schema = await seqOf(await post('response', { ref: 2, body: 'Use one table.\nIn full.' }))
    const page = { path: 'web.md', ref: 4, body: 'The page is at /orders.' }
    return { schema, page: await seqOf(await post('response', page)) }
  }
  const mine = (type: string, more: Record<string, unknown> = {}, key?: string) =>
    append(link, { path: 'api/queue.md', type, author: me, ref: 5, ...more }, key)
  return { ...ws, link, linkId, post, finishNeeded, mine }
}

// Claims the task and does its one step, so that a response can finish it.
async function untilResponse(ws: Awaited<ReturnType<typeof withTaskLink>>) {
  await ws.finishNeeded()
  const { lease } = zAppendResult.parse(await json(await ws.mine('claim')))
  const token = lease?.token
  expect((await ws.mine('step', { token, body: 'Migrated.' })).status).toBe(201)
  return { token, body: 'Imported.' }
}

const posts = (path: string, ref: number | undefined, types: string[]) =>
  types.map((type) => ({ path, type, author: me, ref, body: 'x' }))

describe('a link to one task', () => {
  test('sees its task, the brief and what the tasks it needs came to, and nothing else', async () => {
    const ws = await withTaskLink()
    const { schema, page } = await ws.finishNeeded()
    const own = await seqOf(await ws.post('comment', { ref: 5, body: 'Mind the time zones.' }))
    await ws.post('comment', { ref: 6, body: 'PRIVATE and newer' })

    const log = await logOf(ws.link)
    expect(log.entries.map(({ seq }) => seq)).toEqual([5, schema, page, own])
    // The newest entry of the whole log would say how much goes on elsewhere.
    expect(log).toMatchObject({ cursor: own, head: { seq: own } })

    const thread = zTaskThread.parse(await json(await call(`${ws.link}/tasks/5`, JSON_ONLY)))
    expect(thread.entries.map(({ seq }) => seq)).toEqual([schema, page, own])
    const file = zFileView.parse(await json(await call(`${ws.link}/files/api/queue.md`, JSON_ONLY)))
    expect(file).toMatchObject({ body: '# The brief\n', omitted: { tasks: 0 } })
    expect(file.tasks.map(({ seq }) => seq)).toEqual([5])
    expect(file.entries).toEqual(thread.entries)
    const workspace = zWorkspace.parse(await json(await call(ws.link, JSON_ONLY)))
    expect(workspace).toMatchObject({ link: { task: 5 }, head: { seq: own }, files: [] })

    const instructions = await (await call(ws.link)).text()
    expect(instructions).toContain('Use one table.\n  In full.')
    expect(instructions).toContain('Mind the time zones.')
    const brief = await (await call(`${ws.link}/files/api/queue.md`)).text()
    expect(brief).toBe('# The brief\n\n---\n\nVersion 1 of api/queue.md.\n')
    const browser = await call(ws.link, { headers: { Accept: 'text/html' } })
    expect(browser.headers.get('Content-Type')).toMatch('text/plain')

    const all = [log, thread, file, workspace, instructions, await browser.text()]
    expect(JSON.stringify(all)).not.toContain('PRIVATE')
  })

  test('gets the same 404 for everything else, and adds nothing', async () => {
    const ws = await withTaskLink()
    const own = ['claim', 'comment', 'step', 'stuck', 'response']
    const refused = [
      ...posts('api/queue.md', undefined, ['task', 'comment']),
      ...posts('api/queue.md', 5, ['answer', 'cancel', 'lapse']),
      ...posts('api/queue.md', 6, [...own, 'answer', 'cancel', 'lapse']),
      ...[5, 6].map((ref) => ({
        path: 'api/queue.md',
        type: 'mark',
        author: me,
        ref,
        level: 'first',
      })),
      ...posts('web.md', 4, own),
      ...posts('web.md', 5, own),
    ].map((entry): [string, RequestInit] => [
      '/appends',
      { method: 'POST', body: JSON.stringify(entry) },
    ])
    const push = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/made-up-example',
      keys: {
        p256dh:
          'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
        auth: 'BTBZMqHH6r4Tts7J_aSIgg',
      },
    }
    const requests: [string, RequestInit?][] = [
      ...refused,
      ['/files/web.md'],
      ['/files/api/queue.md?at=1'],
      ['/files/api/queue.md', { method: 'PUT', headers: { 'If-Match': '*' }, body: 'x' }],
      ['/files/api/queue.md', { method: 'DELETE', headers: { 'If-Match': '*' } }],
      ['/tasks/2'],
      ['/tasks/4'],
      ['/tasks/6'],
      ['/log?path=web.md'],
      ['/log?path=web.md', { headers: { Prefer: 'wait=5' } }],
      ['/search?q=brief'],
      ['/search?q=brief', MARKDOWN],
      ['/log?path=web.md', MARKDOWN],
      ['/now'],
      ['/live', { headers: { Upgrade: 'websocket' } }],
      ['/push', { method: 'POST', body: JSON.stringify(push) }],
      ['/links'],
      ['/links', { method: 'POST', body: JSON.stringify({ tier: 'a', task: 5 }) }],
      [`/links/${ws.linkId}`, { method: 'DELETE' }],
    ]
    const before = await logOf(ws.read)
    for (const [path, init] of requests) {
      // oxlint-disable no-await-in-loop -- one at a time keeps the failure readable
      const got = await whole(await call(`${ws.link}${path}`, init))
      expect({ path, init, ...got }).toEqual({
        path,
        init,
        ...(await whole(await call(`${MADE_UP}${path}`, init))),
      })
      expect(got.status).toBe(404)
      // oxlint-enable no-await-in-loop
    }
    for (const tier of ['r', 'w']) {
      // oxlint-disable-next-line no-await-in-loop -- one at a time keeps the failure readable
      expect((await call(ws.link.replace('/a/', `/${tier}/`))).status).toBe(404)
    }
    expect(await logOf(ws.read)).toEqual(before)
  })

  test('says how to do the task, and ends with the response, which can still be retried', async () => {
    const ws = await withTaskLink()
    await ws.finishNeeded()
    const [, request = ''] =
      /```http\n[\s\S]*?\n\n\s*(\{.*\})/.exec(await (await call(ws.link)).text()) ?? []
    const claim = zAppendResult.parse(await json(await append(ws.link, JSON.parse(request), 'one')))
    const { author } = claim.entry
    const token = claim.lease?.token
    const step = { token, author, body: 'Migrated.' }
    expect((await ws.mine('step', step, 'two')).status).toBe(201)
    const response = { token, author, body: 'Imported.' }
    const first = await ws.mine('response', response, 'three')
    expect(first.status).toBe(201)

    const again = await ws.mine('response', response, 'three')
    expect(again.headers.get('Idempotent-Replayed')).toBe('true')
    expect(await json(again)).toEqual(await json(first))

    const entry = { path: 'api/queue.md', type: 'response', ref: 5, ...response }
    const gone = await whole(await call(MADE_UP))
    const ended = await Promise.all([
      ws.mine('response', response),
      ws.mine('response', response, 'four'),
      ws.mine('response', { ...response, body: 'Something else.' }, 'three'),
      ws.mine('step', step, 'two'),
      ws.mine('comment', { body: 'One more thing.' }),
      append(ws.link.replace('/a/', '/w/'), entry, 'three'),
      ...['', '/tasks/5', '/files/api/queue.md', '/log'].map((path) => call(ws.link + path)),
      call(`${ws.link}/log`, { headers: { Prefer: 'wait=5' } }),
    ])
    for (const response404 of await Promise.all(ended.map(whole))) expect(response404).toEqual(gone)

    await expire(ws.id)
    expect((await ws.mine('response', response, 'three')).status).toBe(404)
  })

  test.each([
    ['is cancelled', (ws) => ws.post('cancel', { ref: 5 })],
    [
      'goes with its file, even if another takes its place',
      async (ws) => {
        const file = `${ws.write}/files/api/queue.md`
        const etag = (await call(file)).headers.get('ETag') ?? ''
        await call(file, { method: 'DELETE', headers: { 'If-Match': etag } })
        await writeFile(ws.write, 'api/queue.md', '# Another\n')
      },
    ],
  ] satisfies [string, (ws: Awaited<ReturnType<typeof withTaskLink>>) => Promise<unknown>][])(
    'stops working once its task %s, also for a request that waits',
    async (_, end) => {
      const ws = await withTaskLink()
      const waiting = call(`${ws.link}/log?after=5&type=answer`, { headers: { Prefer: 'wait=10' } })
      await sleep(50)
      await end(ws)
      expect((await waiting).status).toBe(404)
      expect((await call(ws.link)).status).toBe(404)
    },
  )

  test('waits for its own task and the ones it needs, and hears of nothing else', async () => {
    const ws = await withTaskLink()
    const wait = (after: number, seconds: number) =>
      call(`${ws.link}/log?after=${after}&except=${me}`, { headers: { Prefer: `wait=${seconds}` } })
    const quiet = wait(5, 1)
    await sleep(50)
    await ws.post('comment', { ref: 6, body: 'PRIVATE' })
    expect(await json(await quiet)).toMatchObject({ entries: [], cursor: 5, head: { seq: 5 } })

    const needed = wait(5, 10)
    await sleep(50)
    const { schema } = await ws.finishNeeded()
    expect(await json(await needed)).toMatchObject({ entries: [{ seq: schema, ref: 2 }] })

    const stuck = await seqOf(await ws.mine('stuck', { body: 'For Alex: which zone?' }))
    const answered = wait(stuck, 10)
    await sleep(50)
    await ws.post('answer', { ref: 5, body: 'UTC.' })
    expect(await json(await answered)).toMatchObject({
      entries: [{ type: 'answer', body: 'UTC.' }],
    })
  })

  test('hears of a mark or a lapse only when it is about its own task', async () => {
    const ws = await withTaskLink()
    const read = async (path: string, init = MARKDOWN) =>
      (await call(`${ws.link}${path}`, init)).text()
    const lead = (type: string, ref: number, more: Record<string, unknown>) =>
      append(ws.write, { path: 'api/queue.md', type, author: 'lead@devbox', ref, ...more })
    await ws.post('response', { ref: 2, body: 'Use one table.' })
    await ws.post('response', { ref: 4, path: 'web.md', body: 'The page is up.' })
    await ws.mine('claim', { minutes: 60 })
    await ws.post('claim', { ref: 6, minutes: 60 })
    const before = await logOf(ws.link)
    const after = before.cursor

    const quiet = call(`${ws.link}/log?after=${after}`, {
      headers: { ...MARKDOWN.headers, Prefer: 'wait=1' },
    })
    await sleep(50)
    const theirs = [
      await lead('mark', 6, { level: 'first', labels: ['PRIVATE'] }),
      await lead('lapse', 6, { body: 'PRIVATE reason' }),
    ]
    expect(theirs.map(({ status }) => status)).toEqual([201, 201])
    expect(await (await quiet).text()).toBe(`No entries. Cursor: ${after}\n`)
    expect(await read(`/log?after=${after}`)).toBe(`No entries. Cursor: ${after}\n`)
    expect(await logOf(ws.link)).toEqual(before)

    const mark = await seqOf(await lead('mark', 5, { level: 'first', labels: ['cloud'] }))
    const lapse = await seqOf(await lead('lapse', 5, { body: 'Start again.' }))
    const log = await read(`/log?after=${after}`)
    expect(log).toMatch(`Cursor: ${lapse} of ${lapse}\n\n- #${mark} `)
    expect(log).toContain('Start again.')
    expect(await read('')).toContain('- #5 open, 0 of 1 steps done, first [cloud]: Import orders.')

    // Asking for a label gives away neither who has it nor who doesn't.
    for (const path of ['', '/files/api/queue.md']) {
      for (const init of [MARKDOWN, JSON_ONLY]) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time keeps the failure readable
        const [plain, labelled] = [
          await read(path, init),
          await read(`${path}?label=PRIVATE`, init),
        ]
        expect(labelled).toBe(plain)
        expect(plain).not.toContain('PRIVATE')
      }
    }
    expect(await read('/log')).not.toMatch(/PRIVATE|#6/)
  })

  test('reaches no further than the link that made it', async () => {
    const ws = await withTaskLink({ folder: 'api' })
    const { path: narrow } = await linkFor(ws.write, { tier: 'w', folder: 'api' })
    // The task is in web.md, and there is no entry 99.
    for (const task of [4, 99]) {
      // oxlint-disable-next-line no-await-in-loop -- each one is refused on its own
      expect(await codeOf(await postLink(narrow, { tier: 'a', task }))).toBe('invalid_ref')
    }
    expect((await postLink(narrow, { tier: 'a', task: 5, folder: 'web' })).status).toBe(422)

    const { schema, page } = await ws.finishNeeded()
    const { entries } = await logOf(ws.link)
    expect(entries).toMatchObject([{ seq: 5 }, { seq: schema }, { seq: page, redacted: true }])
    expect(await (await call(ws.link)).text()).not.toContain('/orders')
  })

  test('is an append link without a name, to a task that is left to do', async () => {
    const ws = await withTaskLink()
    for (const request of [{ tier: 'r' }, { tier: 'w' }, { tier: 'a', name: 'Alex' }]) {
      // oxlint-disable-next-line no-await-in-loop -- each one is refused on its own
      expect((await postLink(ws.write, { ...request, task: 5 })).status).toBe(422)
    }
    await ws.finishNeeded()
    expect(await codeOf(await postLink(ws.write, { tier: 'a', task: 2 }))).toBe('task_closed')
  })

  test('counts toward the limit, and is listed, only while it works', async () => {
    const ws = await withTaskLink()
    const make = () => postLink(ws.write, { tier: 'a', task: 5 })
    // The workspace's own three links and the one there is, and as many more as the limit leaves.
    const made = await Promise.all(Array.from({ length: LIMITS.links - 4 }, make))
    expect(made.every(({ status }) => status === 201)).toBe(true)
    expect(await codeOf(await make())).toBe('workspace_full')

    await ws.mine('response', await untilResponse(ws))
    const { links } = zLinkList.parse(await json(await call(`${ws.write}/links`)))
    expect(links.map(({ task }) => task)).toEqual([null, null, null])
    expect((await postLink(ws.write, { tier: 'r' })).status).toBe(201)
  })

  test('is no link at all to code from before there were any', async () => {
    const ws = await withTaskLink()
    // That code looks a link up by its secret, ignores `task` and compares this with the key's tier.
    const tiers = await runInDurableObject(env.WORKSPACES.getByName(ws.id), (_, { storage }) =>
      storage.sql
        .exec(`SELECT tier FROM links WHERE id = ?`, ws.linkId)
        .toArray()
        .map(({ tier }) => tier),
    )
    expect(tiers).toHaveLength(1)
    expect(['r', 'a', 'w']).not.toContain(tiers[0])
  })
})
