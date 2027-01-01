import {
  zAppendResult,
  zCreateLinkResult,
  zCreateWorkspaceResponse,
  zLogPage,
  zWorkspace,
} from '@mdplane/contract'
import type { APIRequestContext, Page } from '@playwright/test'
import {
  expect,
  expectAccessible,
  openSheet,
  pickFile,
  reader,
  showStatus,
  sideways,
  swipe,
  test,
} from './fixtures.ts'

type Links = { read: string; append: string; write: string }

// Workspaces are limited to 10 a minute from one address, so the tests here share one per worker
// and run in order. Each test uses files of its own, and its own links where it needs them.
test.describe.configure({ mode: 'default' })

// How many tests this worker has started.
let started = 0

const it = test.extend<
  { files: (contents: Record<string, string>) => Promise<Record<string, string>> },
  { shared: Links }
>({
  shared: [
    async ({ playwright }, use, workerInfo) => {
      const api = await playwright.request.newContext({ baseURL: workerInfo.project.use.baseURL })
      const created = await api.post('/workspaces', { data: {} })
      await use(zCreateWorkspaceResponse.parse(await created.json()).links)
      await api.dispose()
    },
    { scope: 'worker' },
  ],
  // An address for each test. All of them from one come close to the 600 requests a minute that the
  // Worker allows, and how close depends on how fast they run.
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, { workerIndex }) => {
    started += 1
    const address = `2001:db8:${workerIndex}:${started}::1`
    await use({ ...extraHTTPHeaders, 'CF-Connecting-IP': address })
  },
  // Makes files and returns each one's ETag, for later writes.
  files: async ({ request, shared }, use) => {
    await use(async (contents) => {
      const etags: Record<string, string> = {}
      for (const [path, body] of Object.entries(contents)) {
        // oxlint-disable-next-line no-await-in-loop -- files are made in order
        const put = await request.put(`${shared.write}/files/${path}`, {
          headers: { 'If-None-Match': '*', 'Content-Type': 'text/markdown' },
          data: body,
        })
        expect(put.status()).toBe(201)
        etags[path] = put.headers().etag ?? ''
      }
      return etags
    })
  },
})

// A file name of the test's own, so repeated runs in one workspace don't collide.
const named = (name: string) => `${name}-${it.info().repeatEachIndex}.md`

async function newLink(
  request: APIRequestContext,
  shared: Links,
  tier: 'r' | 'a',
  folder?: string,
  name?: string,
) {
  const response = await request.post(`${shared.write}/links`, { data: { tier, folder, name } })
  expect(response.status()).toBe(201)
  return zCreateLinkResult.parse(await response.json())
}

const task = (request: APIRequestContext, link: string, path: string, body: string) =>
  request.post(`${link}/appends`, { data: { path, type: 'task', author: 'lead@devbox', body } })

const badge = (page: Page) => reader(page).status
// The titles of the tasks waiting, oldest first.
const waiting = (page: Page) => reader(page).column('open').locator('.card-title')

it('a revoked link stops following and says the link no longer works', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('revoked')
  await files({ [path]: '# Brief' })
  const own = await newLink(request, shared, 'r')
  await page.goto(`${own.url}#${path}`)
  await expect(badge(page)).toHaveText('Live')

  const revoked = await request.delete(`${shared.write}/links/${own.link.id}`)
  expect(revoked.status()).toBe(204)
  await expect(badge(page)).toHaveText('Ended')
  await expect(page.locator('.notice')).toHaveText(/This link doesn't work/)
  await expectAccessible(page)
})

// A link to one folder can't see all the entries that move the end, so the page asks for it.
it('the details show when the workspace ends now, not when the page was opened', async ({
  page,
  files,
  shared,
}) => {
  await files({ [named('end')]: 'Brief\n' })
  await page.goto(shared.read)
  await expect(badge(page)).toHaveText('Live')
  await page.route(shared.read, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ json: { ...(await response.json()), expiresAt: '2040-02-03T12:00:00Z' } })
  })
  await openSheet(page)
  await reader(page).standing.click()
  await expect(page.locator('.details')).toContainText('3 Feb')
})

it('a fragment that does not decode still opens the workspace', async ({ page, shared, files }) => {
  const path = named('fragment')
  await files({ [path]: '# Brief' })
  await page.goto(`${shared.read}#%E0%A4%A`)
  await expect(badge(page)).toHaveText('Live')
  await expect(page.locator('.notice')).toHaveCount(0)
  // The reader's own listener runs first, so it has seen the change once this one has.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        addEventListener('hashchange', resolve, { once: true })
        location.hash = '%'
      }),
  )
  await expect(badge(page)).toHaveText('Live')
})

it('the board follows the order and labels that the lead sets', async ({
  page,
  request,
  shared,
  files,
}) => {
  // A card that slides past another covers it for a moment, which axe would find fault with.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const path = named('marked')
  await files({ [path]: '# Queue' })
  const [one, two] = [
    zAppendResult.parse(await (await task(request, shared.append, path, 'One')).json()).entry.seq,
    zAppendResult.parse(await (await task(request, shared.append, path, 'Two')).json()).entry.seq,
  ]
  await task(request, shared.append, path, 'Three')
  await page.goto(`${shared.read}#${path}`)
  await expect(waiting(page)).toHaveText(['One', 'Two', 'Three'])

  const mark = (ref: number, data: Record<string, unknown>) =>
    request.post(`${shared.write}/appends`, {
      data: { path, type: 'mark', author: 'lead@devbox', ref, ...data },
    })
  await mark(one, { level: 'later' })
  await mark(two, { level: 'first', labels: ['cloud', 'browser'] })
  const open = reader(page).column('open')
  await expect(open.locator('.card-title, .cards-part')).toHaveText([
    'Two',
    'Three',
    /For later 1/,
    'One',
  ])
  // Each is a tag of its own, and read out as a word of its own.
  const labelled = open.locator('.card', { hasText: 'Two' })
  await expect(labelled.locator('.tags > *')).toHaveText(['First', 'cloud', 'browser'])
  await expect(labelled).toHaveAccessibleName(/Two First cloud browser/)
  await expectAccessible(page)
})

// Opens a workspace as a page does one with a long log: what matters now comes first, with the messages
// after `from`, and the log itself once `arrive` is called.
async function holdLog(page: Page, request: APIRequestContext, base: string, from = 0) {
  const log = zLogPage.parse(await (await request.get(`${base}/log?limit=1500`)).json())
  const entries = log.entries.flatMap((item) => ('redacted' in item ? [] : [item]))
  // The page asks for this only when the workspace says that its log takes several pages.
  await page.route(base, async (route) => {
    if (route.request().isNavigationRequest()) return route.fallback()
    const response = await route.fetch()
    const workspace = zWorkspace.parse(await response.json())
    const head = { ...workspace.head, seq: 2000 }
    return route.fulfill({ response, json: { ...workspace, head } })
  })
  await page.route(`${base}/now`, (route) =>
    route.fulfill({ json: { head: log.head, from, authors: [], entries, finished: [] } }),
  )
  const arrival = Promise.withResolvers<void>()
  await page.route(`${base}/log?*`, async (route) => {
    await arrival.promise
    await route.continue()
  })
  return { log, arrive: arrival.resolve }
}

it('shows where the work stands before the log is here, and checks it once it is', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('opening')
  await files({ [path]: '# Queue' })
  await task(request, shared.append, path, 'Here at once')
  const { log, arrive } = await holdLog(page, request, shared.read)
  await page.goto(`${shared.read}#${path}`)
  await expect(badge(page)).toHaveText('Live')
  await expect(waiting(page)).toHaveText(['Here at once'])
  await task(request, shared.append, path, 'Added since')
  await expect(waiting(page)).toHaveText(['Here at once', 'Added since'])
  await reader(page).show('Messages')
  await expect(reader(page).messages).toContainText('Loading older messages')
  await expect(reader(page).checked).toHaveText('Checking…')

  arrive()
  await expect(reader(page).checked).toHaveText(`${log.head.seq + 1} entries checked`)
  await expect(reader(page).messages).not.toContainText('Loading older messages')
  await expect(reader(page).messages).toContainText('Added since')
})

it('messages left for another view are where they were, though older and newer ones came', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('left')
  await files({ [path]: '# Queue' })
  const writer = await newLink(request, shared, 'a')
  const say = async (body: string) => {
    const data = { path, type: 'comment', author: 'claude@ci', body }
    const reply = await request.post(`${writer.url}/appends`, { data })
    return zAppendResult.parse(await reply.json()).entry.seq
  }
  const seqs: number[] = []
  // Tall ones, so a few are enough to scroll.
  for (let i = 1; i <= 14; i++) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    seqs.push(await say(`Message ${i}${'\n\nMore of it'.repeat(5)}`))
  }
  const { arrive } = await holdLog(page, request, shared.read, seqs[2])
  await page.goto(`${shared.read}#${path}`)
  const { checked, messages, show } = reader(page)
  await show('Messages')
  await expect(messages).toContainText('Loading older messages')
  const reading = messages.getByText('Message 10', { exact: true })
  // The panel scrolls, or the page on a phone.
  await messages.evaluate((el) => {
    el.scrollTop -= 700
    document.documentElement.scrollTop -= 700
  })
  // The place is kept once the scroll has been heard.
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible()
  const before = await reading.boundingBox()

  await show('Board')
  await say('Added since')
  arrive()
  await expect(checked).toContainText('entries checked')
  await show('Messages')
  await expect(messages).not.toContainText('Loading older messages')
  await expect(page.getByRole('button', { name: '1 new message' })).toBeVisible()
  expect((await reading.boundingBox())?.y).toBeCloseTo(before?.y ?? 0, -1)
})

it('reconnects after the live socket drops and misses nothing', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('dropped')
  await files({ [path]: '# Queue' })
  const sockets: Array<() => Promise<void>> = []
  await page.routeWebSocket(/\/live\?after=\d+$/, (socket) => {
    const server = socket.connectToServer()
    sockets.push(async () => {
      await socket.close({ code: 1001 })
      await server.close()
    })
  })
  await page.goto(`${shared.read}#${path}`)
  await expect(badge(page)).toHaveText('Live')

  await sockets[0]?.()
  await expect(badge(page)).toHaveText('Reconnecting…')
  await task(request, shared.append, path, 'Added while the socket was down.')
  await expect(badge(page)).toHaveText('Live')
  await task(request, shared.append, path, 'Added after it came back.')
  await expect(waiting(page)).toHaveText([
    'Added while the socket was down.',
    'Added after it came back.',
  ])
  expect(sockets).toHaveLength(2)
})

// Offline, nothing is retried, so only coming back online can reconnect.
it('coming back online reconnects at once', async ({ page, context, request, shared, files }) => {
  const path = named('offline')
  await files({ [path]: '# Queue' })
  const drops: Array<() => Promise<void>> = []
  await page.routeWebSocket(/\/live\?after=\d+$/, (socket) => {
    const server = socket.connectToServer()
    drops.push(async () => {
      await socket.close({ code: 1001 })
      await server.close()
    })
  })
  await page.goto(`${shared.read}#${path}`)
  await expect(badge(page)).toHaveText('Live')

  await context.setOffline(true)
  await drops[0]?.()
  await expect(badge(page)).toHaveText('Reconnecting…')
  await task(request, shared.append, path, 'Added while offline.')
  await context.setOffline(false)
  await expect(badge(page)).toHaveText('Live')
  await expect(waiting(page)).toHaveText(['Added while offline.'])
  expect(drops).toHaveLength(2)
})

it('switching files while entries stream in loses and misfiles nothing', async ({
  page,
  request,
  shared,
  files,
}) => {
  const [a, b] = [named('a'), named('b')]
  await files({ [a]: '# A', [b]: '# B' })
  const writer = await newLink(request, shared, 'a')
  await page.goto(`${shared.read}#${a}`)
  await expect(badge(page)).toHaveText('Live')

  const sent: Record<string, string[]> = { [a]: [], [b]: [] }
  const posting = (async () => {
    for (let i = 1; i <= 12; i++) {
      for (const path of [a, b]) {
        const body = `${path} task ${i}`
        // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
        await task(request, writer.url, path, body)
        sent[path]?.push(body)
      }
    }
  })()
  for (let i = 0; i < 6; i++) {
    // oxlint-disable-next-line no-await-in-loop -- each switch follows the last
    await pickFile(page, i % 2 === 0 ? b : a)
  }
  await posting

  for (const path of [a, b]) {
    // oxlint-disable-next-line no-await-in-loop -- one file at a time
    await pickFile(page, path)
    // oxlint-disable-next-line no-await-in-loop -- one file at a time
    await expect(waiting(page)).toHaveText(sent[path] ?? [])
  }

  // Back returns to the file before, and the board follows.
  await page.goBack()
  await expect(page).toHaveTitle(new RegExp(`^${a} `))
  await expect(waiting(page).first()).toHaveText(`${a} task 1`)
})

// The browser tells a page that a file was picked as it tells it of Back, and only one closes a task.
it('picking a file leaves an open task open, and Back closes it', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  it.skip(isMobile, 'a phone has no files beside a task')
  const [a, b] = [named('beside-a'), named('beside-b')]
  await files({ [a]: '# A', [b]: '# B' })
  await task(request, shared.append, a, 'Read beside the files')
  await page.goto(`${shared.read}#${a}`)
  const { column, show, thread } = reader(page)
  await column('open').locator('.card').click()
  await show('Messages')
  await pickFile(page, b)
  await expect(page).toHaveTitle(new RegExp(`^${b} `))
  await expect(thread.getByRole('heading')).toHaveText('Read beside the files')

  await page.goBack()
  await expect(thread).toHaveCount(0)
  await expect(page).toHaveTitle(new RegExp(`^${b} `))

  // On the board it lies over the card it was opened from, which still gets the focus back.
  await pickFile(page, a)
  await show('Board')
  await column('open').locator('.card').click()
  await expect(column('open')).toBeHidden()
  await thread.getByRole('button', { name: 'Close thread' }).click()
  await expect(column('open').locator('.card')).toBeFocused()
})

// Titles are often sentences, and the file comes after them.
it('a message names its task and the file without a full stop and a comma together', async ({
  page,
  request,
  shared,
  files,
}) => {
  const folder = `about-${it.info().repeatEachIndex}`
  const path = `${folder}/queue.md`
  await files({ [path]: '# Queue', [`${folder}/other.md`]: '# Other' })
  for (const title of [
    'Put the total on a line of its own.',
    'Does the total need its own line?',
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    const added = await task(request, shared.append, path, title)
    const { entry } = zAppendResult.parse(await added.json())
    const data = { path, type: 'comment', ref: entry.seq, author: 'claude@ci', body: 'Looking' }
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  }
  const own = await newLink(request, shared, 'r', folder)
  await page.goto(own.url)
  const { messages, show } = reader(page)
  await show('Messages')
  await expect(messages.locator('.msg-about')).toHaveText([
    `Put the total on a line of its own, ${path}`,
    `Does the total need its own line? ${path}`,
  ])
})

// Agents on one machine share the end of their names, and those of one kind the start.
it('the agents are named in full, with what each is doing', async ({
  page,
  request,
  shared,
  files,
}) => {
  const folder = `named-${it.info().repeatEachIndex}`
  const path = `${folder}/queue.md`
  await files({ [path]: '# Queue' })
  const title = 'Put the total on a line of its own when there is no room beside it'
  // The last machine's name doesn't fit on a line, even by itself.
  const names = [
    'claude-frontend@mac-studio',
    'claude-ci@mac-studio',
    'codex@build-server-west-2-arm64',
  ]
  for (const author of names) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    const added = await task(request, shared.append, path, title)
    const { entry } = zAppendResult.parse(await added.json())
    const data = { path, type: 'claim', ref: entry.seq, author }
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  }
  const own = await newLink(request, shared, 'r', folder)
  await page.goto(own.url)
  await openSheet(page)
  const agents = page.locator('.side-agent')
  await expect(agents.locator('b')).toHaveText(['lead@devbox', ...names])
  await expect(agents.nth(1)).toContainText(title)
  // How much of each is cut off, at its side or at its foot.
  const cut = await agents
    .locator('b, small')
    .evaluateAll((els) =>
      els.map((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight]),
    )
  expect(Math.max(...cut.flat())).toBeLessThanOrEqual(1)
  // A long one breaks between who it is and where, and not at the first hyphen there's room for.
  const halves = await agents
    .locator('b span')
    .evaluateAll((els) =>
      els.slice(0, -1).map((el) => Math.round(el.getBoundingClientRect().height)),
    )
  expect(new Set(halves).size).toBe(1)
  // Read out, it's one name, with no space where it breaks.
  await expect(agents.nth(1)).toHaveAccessibleName(`${names[0]} ${title}`)
})

it('questions leave room for the work in progress, and scroll by themselves', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  it.skip(isMobile, 'a phone shows a status at a time')
  const path = named('asked')
  await files({ [path]: '# Queue' })
  const claim = async (body: string) => {
    const added = await task(request, shared.append, path, body)
    const { entry } = zAppendResult.parse(await added.json())
    const data = { path, type: 'claim', ref: entry.seq, author: `claude@ci-${entry.seq}` }
    expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  }
  for (let i = 1; i <= 7; i++) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    await task(request, shared.append, path, `For Alex: is part ${i} ready to go out to everyone?`)
  }
  await claim('First in progress')
  // Cards on their way in would still be moving.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${shared.read}#${path}`)
  const { column } = reader(page)
  const [asks, claimed] = [column('asks'), column('claimed')]
  await expect(asks.locator('.card')).toHaveCount(7)
  // One card has all the room it needs, and the questions have the rest.
  await expect(claimed.locator('.card')).toBeInViewport({ ratio: 1 })
  const tall = async () => (await asks.boundingBox())?.height ?? 0
  expect(await tall()).toBeGreaterThan(500)

  await claim('Second in progress')
  await claim('Third in progress')
  await expect(claimed.locator('.card')).toHaveCount(3)
  await expect(claimed.locator('.card').nth(1)).toBeInViewport({ ratio: 1 })
  expect(await tall()).toBeGreaterThan(300)
  const heading = claimed.getByRole('heading')
  const before = await heading.boundingBox()
  await asks.locator('.cards').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await expect(asks.locator('.card').last()).toBeInViewport({ ratio: 1 })
  expect(await heading.boundingBox()).toEqual(before)
  await expectAccessible(page)
})

it.describe('a body that fails to load', () => {
  it.use({ failing: [/\/files\/failing-\d+\.md\?at=/] })

  it('keeps its entry, says why and loads on retry', async ({ page, request, shared, files }) => {
    const path = named('failing')
    const etags = await files({ [path]: '# Version 1' })
    await page.goto(`${shared.read}#${path}`)
    await reader(page).show('Brief')
    const brief = page.getByRole('region', { name: 'Brief' })
    await expect(brief.locator('.prose')).toHaveText('Version 1')

    const bodies = /\/files\/failing-\d+\.md\?at=/
    await page.route(bodies, (route) =>
      route.fulfill({ status: 503, contentType: 'application/problem+json', body: '{}' }),
    )
    const put = await request.put(`${shared.write}/files/${path}`, {
      headers: { 'If-Match': etags[path] ?? '', 'Content-Type': 'text/markdown' },
      data: '# Version 2',
    })
    expect(put.status()).toBe(200)

    // The new version is listed at once, whatever happens to its body.
    const versions = brief.getByRole('combobox', { name: 'Version of the brief' })
    await expect(versions.locator('option')).toHaveCount(2)
    await expect(brief).toContainText("Couldn't load this version.", { timeout: 10_000 })
    await expectAccessible(page)

    await page.unroute(bodies)
    await brief.getByRole('button', { name: 'Try again' }).click()
    await expect(brief.locator('.prose')).toHaveText('Version 2')
  })
})

// A test can't see the browser's own notifications, so the page gets a stand-in that keeps them.
// Without push, it's the page that makes them.
const standInForNotifications = (page: Page) =>
  page.addInitScript(() => {
    class Stand extends EventTarget {
      static permission = 'default'
      static requestPermission = () => Promise.resolve((Stand.permission = 'granted'))
      constructor(title: string, { body }: { body: string }) {
        super()
        document.documentElement.dataset.notified = `${title}: ${body}`
      }
    }
    Object.assign(window, { Notification: Stand })
    Reflect.deleteProperty(window, 'PushManager')
    document.hasFocus = () => false
  })

// The link sees one folder, so nothing the other tests leave undone counts.
it('a notification calls someone back when the work is done', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  const folder = `notify-${it.info().repeatEachIndex}`
  const path = `${folder}/queue.md`
  await files({ [path]: '# Queue' })
  const added = await task(request, shared.append, path, 'Draft the changelog.')
  const { entry } = zAppendResult.parse(await added.json())
  const own = await newLink(request, shared, 'r', folder)
  await page.clock.install()
  await standInForNotifications(page)
  await page.goto(own.url)
  await expect(badge(page)).toHaveText('Live')
  await openSheet(page)
  await reader(page).standing.click()
  const details = page.locator('.details')
  const button = details.getByRole('button', { name: 'Turn on' })
  if (isMobile) {
    await expect(details).toContainText('Your link')
    await expect(button).toHaveCount(0)
    return
  }
  await button.click()
  await expect(details.getByRole('button', { name: 'Turn off' })).toBeVisible()
  // The first one says they're on, so nobody has to wait for news to find out.
  await expect(page.locator('html')).toHaveAttribute('data-notified', /: Notifications are on\./)
  await page.evaluate(() => delete document.documentElement.dataset.notified)
  await expectAccessible(page)

  const append = async (type: string, token?: string) => {
    const response = await request.post(`${shared.append}/appends`, {
      data: { path, type, ref: entry.seq, author: 'codex@ci', body: type, token },
    })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  const { lease } = await append('claim')
  await expect(reader(page).column('claimed').locator('.card')).toHaveCount(1)
  await page.clock.runFor(15_000)
  await expect(page.locator('html')).not.toHaveAttribute('data-notified')
  await append('response', lease?.token)
  await expect(reader(page).column('done').locator('.card')).toHaveCount(1)
  await page.clock.runFor(15_000)
  await expect(page.locator('html')).toHaveAttribute('data-notified', /: The task is done\.$/)
})

it('a stuck task leaves the columns to say what it needs, until someone takes it up', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('stuck')
  await files({ [path]: '# Brief' })
  const post = async (type: string, author: string, more: object) => {
    const data = { path, type, author, ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  const lead = 'lead@devbox'
  const web = await post('task', lead, { body: 'Deploy web' })
  const billing = await post('task', lead, { body: 'Deploy billing' })
  await post('claim', 'claude@laptop', { ref: web.entry.seq })
  const { lease } = await post('claim', 'codex@ci', { ref: billing.entry.seq })
  // A card that has just been posted on is tinted for a moment, which is no time to check contrast.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${shared.read}#${path}`)
  const { column, thread } = reader(page)
  const claimed = column('claimed').locator('.card')
  const asks = column('asks')
  await expect(claimed.locator('.card-title')).toHaveText(['Deploy billing', 'Deploy web'])
  await expect(asks).toHaveCount(0)

  const body = 'Alex: please approve https://github.com/example/helm/pull/212.\n\nIt adds a region.'
  await post('stuck', 'codex@ci', { ref: billing.entry.seq, body, token: lease?.token })
  await expect(claimed.locator('.card-title')).toHaveText(['Deploy web'])
  await expect(asks.locator('.card-title')).toHaveText(['Alex: please approve helm#212.'])
  await expect(asks.locator('.card')).toContainText('codex@ci is stuck on “Deploy billing”')
  await showStatus(page, 'asks')
  await expect(asks.getByRole('link', { name: 'helm#212' })).toHaveAttribute(
    'href',
    'https://github.com/example/helm/pull/212',
  )
  await expectAccessible(page)
  await asks.locator('.card').click()
  await expect(thread.locator('.thread-head')).toContainText('Stuck, codex@ci needs help since')
  await expect(thread.locator('.msg').last()).toContainText('Stuck Alex: please approve')
  await expect(thread.locator('.msg').last()).toContainText('It adds a region.')
  await expectAccessible(page)

  await page.keyboard.press('Escape')
  await post('claim', 'codex@ci', { ref: billing.entry.seq })
  await expect(asks).toHaveCount(0)
  await expect(claimed.locator('.card-title')).toHaveText(['Deploy billing', 'Deploy web'])
})

it('a task in progress keeps its place, and says when nobody has heard of it for a while', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('quiet')
  await files({ [path]: '# Brief' })
  const post = async (type: string, more: object) => {
    const data = { path, type, author: 'codex@ci', ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  const web = await post('task', { body: 'Deploy web' })
  const billing = await post('task', { body: 'Deploy billing' })
  await post('claim', { ref: web.entry.seq })
  await post('claim', { ref: billing.entry.seq })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await page.goto(`${shared.read}#${path}`)
  const { column } = reader(page)
  await showStatus(page, 'claimed')
  const cards = column('claimed').locator('.card')
  const titles = cards.locator('.card-title')
  await expect(titles).toHaveText(['Deploy billing', 'Deploy web'])
  // Hearing of the older one doesn't move it over the newer.
  await post('comment', { ref: web.entry.seq, body: 'Halfway there.' })
  await expect(cards.last()).toContainText('Halfway there.')
  await expect(titles).toHaveText(['Deploy billing', 'Deploy web'])
  await expect(cards.filter({ hasText: 'quiet' })).toHaveCount(0)

  await page.clock.runFor(31 * 60_000)
  await expect(cards.filter({ hasText: /quiet\s3\dm/ })).toHaveCount(2)
  await expectAccessible(page)
})

// Cards used to snap to a new place when another entry arrived while they were moving, and everything
// under a row that joined a column jumped down by it.
it('the board moves from where it was, and keeps what is being read in place', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('moves')
  await files({ [path]: '# Brief' })
  const post = async (type: string, more: object) => {
    const data = { path, type, author: 'codex@ci', ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  const tasks: number[] = []
  for (let i = 1; i <= 16; i++) {
    // oxlint-disable-next-line no-await-in-loop -- tasks are numbered in order
    tasks.push((await post('task', { body: `Task ${i}` })).entry.seq)
  }
  const [first = 0, second = 0, third = 0] = tasks
  await post('claim', { ref: first })
  // Holds every movement at its start, so a card is seen where it sets off from.
  await page.addInitScript(() => {
    // oxlint-disable-next-line typescript/unbound-method -- it's called on the element again
    const { animate } = Element.prototype
    Element.prototype.animate = function (...options) {
      const animation = animate.apply(this, options)
      if (Reflect.has(window, 'held')) animation.pause()
      return animation
    }
  })
  await page.goto(`${shared.read}#${path}`)
  const { card, column, show } = reader(page)
  await show('Board')
  await showStatus(page, 'open')
  await expect(card(third)).toBeVisible()
  // Where every card and heading is, but for cards that have gone to another column.
  const tops = async (...gone: number[]) => {
    const all = await page.locator('.card[data-task], .col-head').evaluateAll((els) =>
      els.map((el): [string, number] => {
        const name = el.dataset.task ?? el.textContent.replace(/\d+/, '').trim()
        return [name, Math.round(el.getBoundingClientRect().top)]
      }),
    )
    return Object.fromEntries(all.filter(([name]) => !gone.includes(Number(name))))
  }

  await page.evaluate(() => Reflect.set(window, 'held', true))
  const before = await tops()
  await post('claim', { ref: second })
  await expect(column('claimed').locator('.card')).toHaveCount(2)
  expect(before).toMatchObject(await tops(second))
  // They're all on their way now, and set off again from where they are.
  await post('claim', { ref: third })
  await expect(column('claimed').locator('.card')).toHaveCount(3)
  expect(before).toMatchObject(await tops(second, third))

  // Scrolled down, there's nothing to move: the page goes with what's being read.
  await page.reload()
  await expect(column('claimed').locator('.card')).toHaveCount(3)
  await showStatus(page, 'open')
  const read = card(tasks[12] ?? 0)
  await read.evaluate((el) => el.scrollIntoView({ block: 'start' }))
  const top = await read.evaluate((el) => el.getBoundingClientRect().top)
  await post('claim', { ref: tasks[3] })
  await expect(column('claimed').locator('.card')).toHaveCount(4)
  await expect
    .poll(async () => Math.abs((await read.evaluate((el) => el.getBoundingClientRect().top)) - top))
    .toBeLessThan(2)
})

it.describe('a question', () => {
  // Someone else's answer gets there first.
  it.use({ failing: [/\/appends$/] })

  it('a person answers a stuck agent from the board, and its task opens again', async ({
    page,
    request,
    shared,
    files,
  }) => {
    const path = named('answer')
    await files({ [path]: '# Brief' })
    const post = async (type: string, more: object) => {
      const data = { path, type, author: 'codex@ci', ...more }
      const response = await request.post(`${shared.append}/appends`, { data })
      expect(response.status()).toBe(201)
      return zAppendResult.parse(await response.json())
    }
    const { entry } = await post('task', { body: 'Deploy billing' })
    const ref = entry.seq
    const ask = async (body: string) => {
      const { lease } = await post('claim', { ref })
      await post('stuck', { ref, body, token: lease?.token })
    }
    await ask('For alex: can this go out today?')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { column, thread } = reader(page)
    const asks = column('asks').locator('.card')
    const form = thread.locator('.answer')

    // A read link shows the question and says where it can be answered.
    await page.goto(`${shared.read}#${path}`)
    await asks.click()
    await expect(form).toContainText('This link can only read.')
    await expectAccessible(page)

    await page.goto(`${shared.append}#${path}`)
    await expect(asks).toContainText('Can this go out today?')
    await expect(asks).toContainText('codex@ci asks alex about “Deploy billing”')
    await asks.click()
    await expect(form.getByLabel('From')).toHaveValue('Alex')
    await expectAccessible(page)
    await form.getByRole('button', { name: 'Yes' }).click()
    await expect(form).toHaveCount(0)
    await expect(thread.locator('.msg').last()).toContainText('Answered Yes.')
    await expect(thread.locator('.thread-head')).toContainText('Open, Alex answered at')
    await page.keyboard.press('Escape')
    await expect(asks).toHaveCount(0)
    await expect(column('open').locator('.card')).toContainText('Alex: Yes.')

    // A question that yes doesn't answer needs words. Someone else can get there first.
    await ask('For alex: is it for eu-west or us-east?')
    await expect(asks).toHaveCount(1)
    await showStatus(page, 'asks')
    await asks.click()
    const send = form.getByRole('button', { name: 'Send' })
    await expect(send).toBeDisabled()
    await form.getByLabel('Your answer').fill('Only eu-west.')
    await page.route('**/appends', (route) =>
      route.fulfill({ status: 409, json: { code: 'not_stuck' } }),
    )
    await send.click()
    await expect(form.getByRole('alert')).toHaveText('Someone else has answered this.')
    await page.unroute('**/appends')
    await send.click()
    await expect(thread.locator('.msg').last()).toContainText('Answered Only eu-west.')
  })

  it('half an answer is still there after a swipe to another question', async ({
    page,
    shared,
    request,
    files,
    browserName,
    isMobile,
  }) => {
    it.skip(!isMobile, 'phones only')
    const path = named('drafts')
    await files({ [path]: '# Brief' })
    for (const body of ['For alex: which region?', 'For alex: which plan?']) {
      // oxlint-disable-next-line no-await-in-loop -- tasks are numbered in order
      expect((await task(request, shared.append, path, body)).status()).toBe(201)
    }
    const { column, thread } = reader(page)
    await page.goto(`${shared.append}#${path}`)
    await column('asks').locator('.card').first().click()
    const field = thread.getByLabel('Your answer')
    await field.fill('eu-west, unless')
    await expect(thread.locator('.thread-next')).toContainText('1 of 2')
    await swipe(page, browserName, -220)
    await expect(thread.locator('.thread-next')).toContainText('2 of 2')
    await expect(field).toHaveValue('')
    await swipe(page, browserName, 220)
    await expect(thread.locator('.thread-next')).toContainText('1 of 2')
    await expect(field).toHaveValue('eu-west, unless')
  })

  it('a person answers a question with steps, which stay for the agents', async ({
    page,
    shared,
    request,
    files,
  }) => {
    const path = named('question-steps')
    await files({ [path]: '# Brief' })
    const body = 'For alex: which region?\n- [ ] Deploy'
    expect((await task(request, shared.append, path, body)).status()).toBe(201)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { column, thread } = reader(page)
    await page.goto(`${shared.append}#${path}`)
    await column('asks').locator('.card').click()
    const form = thread.locator('.answer')
    await form.getByLabel('Your answer').fill('eu-west.')
    await form.getByRole('button', { name: 'Send' }).click()
    await expect(form).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(column('asks').locator('.card')).toHaveCount(0)
    await expect(column('open').locator('.card')).toHaveCount(1)
  })

  it("a link with someone's name on it is the only one that answers as them", async ({
    page,
    request,
    shared,
    files,
  }) => {
    const path = named('own-link')
    await files({ [path]: '# Brief' })
    // The other tests share this workspace, and a name is on one link in it.
    const person = `Kai-${it.info().workerIndex}-${it.info().repeatEachIndex}`
    const own = await newLink(request, shared, 'a', undefined, person)
    const added = await task(request, shared.append, path, 'For kai: can this go out?')
    expect(added.status()).toBe(201)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const { column, thread, standing } = reader(page)
    const asks = column('asks').locator('.card')
    const form = thread.locator('.answer')

    await page.goto(`${shared.append}#${path}`)
    await asks.click()
    await form.getByLabel('From').fill(person)
    await form.getByRole('button', { name: 'Yes' }).click()
    await expect(form.getByRole('alert')).toContainText('That name has a link of its own.')
    await expectAccessible(page)

    await page.goto(`${own.url}#${path}`)
    await openSheet(page)
    await standing.click()
    await expect(page.locator('.details')).toContainText(`add to the log as ${person}`)
    await page.keyboard.press('Escape')
    await asks.click()
    await expect(form).toContainText(`From ${person}`)
    await expect(form.getByRole('textbox')).toHaveCount(1)
    await expectAccessible(page)
    await form.getByRole('button', { name: 'Yes' }).click()
    const done = column('done').locator('.card')
    await expect(done).toContainText('Yes.')
    await expect(done).toContainText(person)
  })
})

it.describe('in the overview', () => {
  it.use({ opensOn: 'overview' })

  it("a question stands under the name of who it's for, until they answer it", async ({
    page,
    request,
    shared,
    files,
  }) => {
    const path = named('overview')
    await files({ [path]: '# Brief' })
    const data = { path, type: 'task', author: 'lead@devbox', body: 'For jodie: can we go live?' }
    expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${shared.append}#${path}`)
    const name = page.locator('.ov-people').getByText('Jodie')
    await expect(name).toBeVisible()
    await name.click()
    const { thread } = reader(page)
    await expect(thread.locator('.answer').getByLabel('From')).toHaveValue('Jodie')
    await expectAccessible(page)
    await thread.getByRole('button', { name: 'Yes' }).click()
    await expect(name).toHaveCount(0)
  })

  it('a count rolls as work moves, and lets go of its tasks once there are none', async ({
    page,
    request,
    shared,
    files,
  }) => {
    const path = named('counts')
    await files({ [path]: '# Brief' })
    const post = async (type: string, more: object) => {
      const data = { path, type, author: 'codex@ci', ...more }
      const response = await request.post(`${shared.append}/appends`, { data })
      expect(response.status()).toBe(201)
      return zAppendResult.parse(await response.json())
    }
    const { entry } = await post('task', { body: 'Deploy billing' })
    await post('task', { body: 'Write the notes' })
    const { lease } = await post('claim', { ref: entry.seq })
    // A roll is over in half a second, so they're written down as they start.
    await page.addInitScript(() => {
      const rolls: string[] = []
      new MutationObserver((changes) => {
        for (const { target } of changes) {
          const roll = target instanceof HTMLElement ? target.dataset['roll'] : undefined
          const kind = target.parentElement?.closest<HTMLElement>('[data-kind]')?.dataset['kind']
          if (roll) rolls.push(`${kind} ${roll.replaceAll('\n', ' ')}`)
        }
        document.documentElement.dataset.rolls = rolls.toSorted().join(', ')
      }).observe(document, { attributeFilter: ['data-roll'], subtree: true })
    })
    const root = page.locator('html')
    await page.goto(`${shared.read}#${path}`)
    const counts = page.getByRole('group', { name: 'Show only' })
    const count = (name: string) => counts.getByRole('button', { name })
    const listed = page.getByRole('list', { name: 'Tasks' }).getByRole('button')
    await expect(count('in progress')).toHaveText(/1\s*in progress/)
    await count('in progress').click()
    await expect(listed).toHaveText([/Deploy billing/])
    await expect(root).not.toHaveAttribute('data-rolls')

    await post('response', { ref: entry.seq, body: 'Live.', token: lease?.token })
    await expect(count('done')).toHaveText(/1\s*done/)
    // Fewer come down from above, so that one is drawn the other way up.
    await expect(root).toHaveAttribute('data-rolls', 'claimed 0 1, done 0 1')
    await expect(page.locator('[data-roll]')).toHaveCount(0)
    await expect(count('in progress')).toBeDisabled()
    await expect(count('in progress')).toHaveAttribute('aria-pressed', 'false')
    // All of this file's again. Other files' questions are listed with them.
    await expect(listed.filter({ hasText: /Deploy billing|Write the notes/ })).toHaveCount(2)

    // Someone who's searching knows why the counts change.
    await page.getByRole('searchbox', { name: 'Search tasks and messages' }).fill('notes')
    await expect(count('done')).toHaveText(/0\s*done/)
    await expect(root).toHaveAttribute('data-rolls', 'claimed 0 1, done 0 1')
  })
})

it('a question is set apart, and a card says who wrote its latest comment', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('asks')
  await files({ [path]: '# Brief' })
  const post = async (type: string, author: string, more: object) => {
    const data = { path, type, author, ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json()).entry.seq
  }
  const ref = await post('task', 'lead@devbox', { body: 'Deploy billing' })
  await post('claim', 'codex@ci', { ref })
  await post('comment', 'codex@ci', { ref, body: '## Progress\n\n**Built** the image.' })
  const asked = await post('task', 'codex@ci', { body: 'For alex: can we deploy on a Friday?' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${shared.read}#${path}`)
  const { card, column } = reader(page)
  await expect(column('asks').locator('.card')).toHaveCount(1)
  await expect(card(asked).locator('.card-title')).toHaveText('Can we deploy on a Friday?')
  await expect(card(asked)).toContainText('codex@ci asks alex')
  await expect(column('open').locator('.card')).toHaveCount(0)

  await expect(card(ref).locator('.card-say')).toHaveText('Built the image.')
  await post('comment', 'claude@laptop', { ref, body: 'Use the new registry.' })
  await expect(card(ref).locator('.card-say')).toHaveText('claude@laptop: Use the new registry.')
  await expectAccessible(page)
})

it('a task shows how far through its steps it is', async ({ page, request, shared, files }) => {
  const path = named('steps')
  await files({ [path]: '# Brief' })
  const post = async (type: string, more: object) => {
    const data = { path, type, author: 'codex@ci', ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  const body = 'Deploy billing\n- [ ] Deploy\n- [ ] Check the logs'
  const { entry } = await post('task', { body })
  const ref = entry.seq
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${shared.read}#${path}`)
  const card = reader(page).card(ref)
  await expect(card).toContainText('2 steps')
  const { lease } = await post('claim', { ref })
  await expect(card).toContainText(/0 of 2 steps done,.*Deploy/s)
  await post('step', { ref, body: 'Live on every host.', token: lease?.token })
  await expect(card).toContainText(/1 of 2 steps done,.*Check the logs/s)
  await expect(card).toContainText('Live on every host.')

  await showStatus(page, 'claimed')
  await card.click()
  const { thread } = reader(page)
  await expect(thread.locator('.checklist li')).toHaveText(['Deploy, done', 'Check the logs'])
  await expect(thread.locator('.msg').last()).toContainText('Deploy Live on every host.')
  await expectAccessible(page)
})

it('a task that needs another waits for it, and says so', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  const path = named('needs')
  await files({ [path]: '# Brief' })
  const post = async (type: string, more: object) => {
    const data = { path, type, author: 'codex@ci', ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json()).entry.seq
  }
  const first = await post('task', { body: 'Deploy billing' })
  const second = await post('task', { body: `Announce it\nNeeds #${first}` })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${shared.read}#${path}`)
  const card = reader(page).card(second)
  await expect(card).toContainText(`After #${first}`)
  await card.click()
  const { thread } = reader(page)
  await expect(thread.locator('.thread-head')).toContainText(`Waiting for #${first}`)
  await expectAccessible(page)

  await post('response', { ref: first, body: 'Live.' })
  await expect(thread.locator('.thread-head')).toContainText('Open, waiting for an agent')
  await expect(card).not.toContainText('After')
  await expect(thread.locator('.aside li')).toHaveText('Deploy billing Done')
  await thread.getByRole('button', { name: 'Deploy billing' }).click()
  await expect(thread.getByRole('heading')).toHaveText('Deploy billing')

  // Work found later goes in front of a task that was already open.
  const fix = await post('task', { body: `Fix the changelog\nBlocks #${second}` })
  await expect(card).toContainText(`After #${fix}`)
  // On a phone the way back is through the task this one was opened from.
  if (isMobile) await thread.getByRole('button', { name: 'Back to Announce it' }).click()
  else {
    await thread.getByRole('button', { name: 'Close thread' }).click()
    await card.click()
  }
  await expect(thread.locator('.aside li')).toHaveText([
    'Deploy billing Done',
    'Fix the changelog Open',
  ])
  await thread.getByRole('button', { name: 'Fix the changelog' }).click()
  await expect(thread.locator('.aside')).toContainText('Blocks')
  await expect(thread.locator('.aside li')).toHaveText('Announce it Waiting')
})

it('the board marks claimed tasks that may change the same files, for as long as both are', async ({
  page,
  request,
  shared,
  files,
}) => {
  const [api, docs] = [named('changes-api'), named('changes-docs')]
  await files({ [api]: '# API', [docs]: '# Docs' })
  const post = async (path: string, type: string, more: object) => {
    const data = { path, type, author: 'codex@ci', ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json())
  }
  // Paths of this run's own, since the tests share a workspace.
  const folder = named('changes')
  const add = async (path: string, title: string, changes: string) =>
    (await post(path, 'task', { body: `${title}\nChanges: ${folder}/${changes}` })).entry.seq
  const orders = await add(api, 'Page the orders', '*')
  const guide = await add(docs, 'Write the guide', 'guide.md')
  await post(api, 'claim', { ref: orders })
  await page.goto(`${shared.read}#${api}`)
  const card = reader(page).card(orders)
  await expect(card).toContainText('codex')
  await expect(card).not.toContainText('same files')

  // The other one is in a file that isn't in view.
  const { lease } = await post(docs, 'claim', { ref: guide, author: 'claude@laptop' })
  await expect(card).toContainText(`May change the same files as #${guide}`)
  await expectAccessible(page)

  await pickFile(page, docs)
  await expect(reader(page).card(guide)).toContainText(`May change the same files as #${orders}`)
  await post(docs, 'response', { ref: guide, token: lease?.token, body: 'Written.' })
  await pickFile(page, api)
  await expect(card).not.toContainText('same files')
})

it('a claim is its holder’s for as long as the log has nothing else to say', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  it.skip(isMobile, 'phones have no notifications')
  const path = named('held')
  await files({ [path]: '# Queue' })
  const { entry } = zAppendResult.parse(
    await (await task(request, shared.append, path, 'Draft the changelog.')).json(),
  )
  const claim = { path, type: 'claim', ref: entry.seq, author: 'codex@ci' }
  expect((await request.post(`${shared.append}/appends`, { data: claim })).status()).toBe(201)
  await page.clock.install()
  await standInForNotifications(page)
  await page.goto(`${shared.read}#${path}`)
  await expect(badge(page)).toHaveText('Live')
  await openSheet(page)
  await reader(page).standing.click()
  await page.locator('.details').getByRole('button', { name: 'Turn on' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-notified', /: Notifications are on\./)
  await page.evaluate(() => delete document.documentElement.dataset.notified)

  // Renewals aren't in the log, so a page can't know how long the claim has left. It ran out only
  // when the log says so.
  await page.clock.runFor(60 * 60_000)
  await expect(reader(page).card(entry.seq)).toHaveAttribute('data-status', 'claimed')
  await expect(page.locator('html')).not.toHaveAttribute('data-notified')
})

it('a claim that someone ends says who did it and why', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('freed')
  await files({ [path]: '# Queue' })
  const { entry } = zAppendResult.parse(
    await (await task(request, shared.append, path, 'Draft the changelog.')).json(),
  )
  const about = { path, ref: entry.seq }
  const claim = { ...about, type: 'claim', author: 'codex@ci', minutes: 120 }
  expect((await request.post(`${shared.append}/appends`, { data: claim })).status()).toBe(201)
  await page.goto(`${shared.read}#${path}`)
  const card = reader(page).card(entry.seq)
  await expect(card).toHaveAttribute('data-status', 'claimed')

  const body = 'Its machine is down.'
  const lapse = { ...about, type: 'lapse', author: 'lead@devbox', body }
  expect((await request.post(`${shared.write}/appends`, { data: lapse })).status()).toBe(201)
  await expect(card).toHaveAttribute('data-status', 'open')
  await expect(card).toContainText(`lead@devbox: ${body}`)
  await showStatus(page, 'open')
  await card.click()
  await expect(page.locator('.thread-head')).toContainText('freed by lead@devbox at')
})

it('a phone names the file in view, and keeps it when another arrives before it', async ({
  page,
  shared,
  files,
}) => {
  const folder = `menu-${it.info().repeatEachIndex}`
  await files({ [`${folder}/a.md`]: '# A', [`${folder}/d.md`]: '# D', [`${folder}/e.md`]: '# E' })
  await page.setViewportSize({ width: 412, height: 760 })
  await page.goto(shared.read)
  const sheet = page.getByRole('dialog', { name: 'Files and agents' })
  const bar = page.locator('.rd-open')
  await bar.click()
  await sheet.getByRole('button', { name: folder }).click()
  await sheet.getByRole('button', { name: 'e.md' }).click()
  await expect(sheet).toBeHidden()
  await expect(bar).toContainText('e.md')
  await bar.click()
  await sheet.getByRole('button', { name: 'd.md' }).click()
  await expect(bar).toContainText('d.md')
  await files({ [`${folder}/b.md`]: '# B' })
  await bar.click()
  await expect(sheet.getByRole('button', { name: 'b.md' })).toBeVisible()
  await expect(bar).toContainText('d.md')
  await expect(sheet.locator('[aria-current="true"]')).toContainText('d.md')
})

it('a long message opens where it is, and the panel follows again at the end', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('long')
  await files({ [path]: '# Notes' })
  const post = async (body: string) => {
    const response = await request.post(`${shared.append}/appends`, {
      data: { path, type: 'comment', author: 'codex@ci', body },
    })
    expect(response.status()).toBe(201)
  }
  await post(Array.from({ length: 80 }, (_, i) => `Line ${i + 1}`).join('\n'))
  await page.goto(`${shared.read}#${path}`)
  const { messages, show } = reader(page)
  await show('Messages')
  const message = messages.locator('.msg').last()
  const before = await message.boundingBox()
  await message.getByRole('button', { name: 'Show all 80 lines' }).click()
  await expect(message.getByRole('button')).toHaveCount(0)
  expect((await message.boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0)

  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await post('The newest.')
  await expect(messages.getByText('The newest.')).toBeInViewport()
})

// Agents write markdown whether or not they're asked to, and a result is what most people open a link
// to read.
it('a message shows its markdown, and its links work', async ({ page, request, shared, files }) => {
  const path = named('markdown')
  await files({ [path]: '# Queue' })
  const added = await task(request, shared.append, path, 'Move CI to Node 22.')
  const { entry } = zAppendResult.parse(await added.json())
  const body = [
    '## Result',
    '**CI is green.** PR: https://example.com/pull/482, after [three runs](https://example.com/runs).',
    '1. Install it:\n\n   ```sh\n   pnpm install\n   ```\n\n2. Skip `*.log`',
    'one line\nand the next',
  ].join('\n\n')
  const data = { path, type: 'response', author: 'codex@ci', ref: entry.seq, body }
  expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)

  await page.goto(`${shared.read}#${path}`)
  const { card, messages, show, thread } = reader(page)
  await card(entry.seq).click()
  for (const [name, href] of [
    ['https://example.com/pull/482', 'https://example.com/pull/482'],
    ['three runs', 'https://example.com/runs'],
  ]) {
    // oxlint-disable-next-line no-await-in-loop -- one link after another
    await expect(thread.getByRole('link', { name })).toHaveAttribute('href', href ?? '')
  }
  await expect(thread.locator('li pre')).toHaveText('pnpm install')
  await expect(thread.locator('strong')).toHaveText('CI is green.')
  // A message's own headings would get in among the page's.
  await expect(thread.getByRole('heading')).toHaveText('Move CI to Node 22.')
  expect(await thread.getByText('one line').innerText()).toBe('one line\nand the next')
  await expectAccessible(page)

  // On a phone the thread covers the rest.
  await thread.getByRole('button', { name: /^(Close thread|Back to )/ }).click()
  await show('Messages')
  await expect(messages.getByRole('link', { name: 'three runs' })).toBeVisible()
})

// An agent told someone it had asked a question in entry #43. It was a comment about no task, so it
// was nowhere on the board, and nothing said which message it was.
it('a number leads to a message that is not on the board', async ({
  page,
  request,
  shared,
  files,
}) => {
  const [path, other] = [named('numbers'), named('numbers-other')]
  await files({ [path]: '# Queue', [other]: '# Other' })
  const post = async (body: string, more: object = {}) => {
    const data = { path, type: 'comment', author: 'codex@ci', body, ...more }
    const response = await request.post(`${shared.append}/appends`, { data })
    expect(response.status()).toBe(201)
    return zAppendResult.parse(await response.json()).entry.seq
  }
  const ref = await post('Merge the pull requests', { type: 'task' })
  const asked = await post('Can we merge #1 and #2?')
  // Enough to put it off the screen. Their order doesn't matter, and one at a time is slow.
  for (let sent = 0; sent < 90; sent += 10) {
    // oxlint-disable-next-line no-await-in-loop -- ten at a time
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        post(`Update ${sent + i}`, { author: i % 2 ? 'codex@ci' : 'claude@laptop' }),
      ),
    )
  }
  await post(`Waiting on entry #${asked} and task #${ref}, not on #${asked}.`, { path: other })

  // From another file, narrowed to that file's messages.
  await page.goto(`${shared.read}#${other}`)
  const { messages, show, thread } = reader(page)
  await show('Messages')
  const last = messages.locator('.msg').last()
  // The number by itself could be a pull request, so it isn't a way to anything.
  await expect(last.getByRole('button')).toHaveText([`#${asked}`, `#${ref}`])
  await expectAccessible(page)
  await last.getByRole('button', { name: `#${asked}` }).click()
  const found = messages.locator('.msg[aria-current]')
  await expect(found).toContainText('Can we merge #1 and #2?')
  await expect(found).toBeInViewport()
  await expect(messages).toBeFocused()
  // The way back is there at once, not when the page next redraws its times.
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible({ timeout: 3_000 })
  await expect(page).toHaveURL(new RegExp(`#${path}$`))
  await expectAccessible(page)

  // Reading on isn't pulled back to it when more arrives.
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await post('The newest.')
  await expect(messages.getByText('The newest.')).toBeInViewport()

  const search = page.getByRole('searchbox', { name: 'Search tasks and messages' })
  await show('Board')
  await search.fill(String(asked))
  await page.getByRole('button', { name: `Go to #${asked}` }).click()
  await expect(found).toBeInViewport()
  await expect(search).toHaveValue('')
  await search.fill(`#${ref}`)
  await search.press('Enter')
  await expect(thread.getByRole('heading')).toHaveText('Merge the pull requests')
})

// Its source is long enough to cut, but blank lines and fences aren't drawn.
it('a message that shows in full has no button for more', async ({
  page,
  request,
  shared,
  files,
}) => {
  const path = named('whole')
  await files({ [path]: '# Notes' })
  const body = 'Fixed.\n\n- Cause\n- Fix\n\n```sh\npnpm test\n```\n\nIt passes.\n\nThe end.'
  const data = { path, type: 'comment', author: 'codex@ci', body }
  expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  await page.goto(`${shared.read}#${path}`)
  const { messages, show } = reader(page)
  await show('Messages')
  await expect(messages.getByText('The end.')).toBeInViewport()
  await expect(messages.getByRole('button', { name: /Show all/ })).toHaveCount(0)
})

it('a long message that is all code is cut too', async ({ page, request, shared, files }) => {
  const path = named('code')
  await files({ [path]: '# Notes' })
  const code = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join('\n')
  const data = { path, type: 'comment', author: 'codex@ci', body: `\`\`\`\n${code}\n\`\`\`` }
  expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  await page.goto(`${shared.read}#${path}`)
  const { messages, show } = reader(page)
  await show('Messages')
  const message = messages.locator('.msg-text')
  const height = async () => (await message.locator('pre').boundingBox())?.height ?? 0
  await expect(message).toBeVisible()
  const cut = (await message.boundingBox())?.height ?? 0
  expect(cut).toBeLessThan(250)
  await messages.getByRole('button', { name: 'Show all 40 lines' }).click()
  await expect.poll(height).toBeGreaterThan(cut * 2)
})

const tableRow = (n: number) =>
  `| tests/a_rather_long_file_name_${n}.spec.ts | passed | ${n} | https://example.com/runs/${n} |`
const tableRows = (length: number) => Array.from({ length }, (_, i) => tableRow(i + 1)).join('\n')

it('a message shows a table and ticked boxes', async ({ page, request, shared, files }) => {
  const path = named('table')
  await files({ [path]: '# Notes' })
  const head = '| File | Result | Seconds | Run |\n|---|---|--:|---|'
  for (const body of [
    `- [x] Fix\n- [ ] Deploy\n\n${head}\n${tableRows(2)}`,
    `${head}\n${tableRows(30)}`,
  ]) {
    const data = { path, type: 'comment', author: 'codex@ci', body }
    // oxlint-disable-next-line no-await-in-loop -- messages are posted in order
    expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  }
  await page.goto(`${shared.read}#${path}`)
  const { messages, show } = reader(page)
  await show('Messages')
  const [short, long] = [
    messages.locator('.msg-text').first(),
    messages.locator('.msg-text').last(),
  ]
  await expect(short.getByRole('cell', { name: 'passed' })).toHaveCount(2)
  await expect(short.getByRole('columnheader', { name: 'Seconds' })).toHaveCSS(
    'text-align',
    'right',
  )
  await expect(short.getByRole('listitem')).toHaveText([/Done:\s*Fix/, /To do:\s*Deploy/])
  // The table scrolls when it has to, and the page around it never does.
  expect(await sideways(messages)).toEqual([0])
  await expectAccessible(page)

  const height = async () => (await long.boundingBox())?.height ?? 0
  expect(await height()).toBeLessThan(270)
  // Enough of its rows to tell what it is.
  expect(await height()).toBeGreaterThan(150)
  await messages.getByRole('button', { name: 'Show all 31 lines' }).click()
  await expect(messages.getByRole('button', { name: /Show all/ })).toHaveCount(0)
  await expect(long.getByRole('row').last()).toBeVisible()
  expect((await long.getByRole('table').boundingBox())?.height).toBeGreaterThan(600)
})

it('the keyboard shows the rest of a cut message when it reaches a link there', async ({
  page,
  request,
  shared,
  files,
  browserName,
}) => {
  it.skip(browserName === 'webkit', 'Safari takes another key to reach a link')
  const path = named('cut')
  await files({ [path]: '# Notes' })
  const steps = Array.from({ length: 12 }, (_, i) => `- Step ${i + 1}`).join('\n')
  const body = `${steps}\n\nAll of them: https://example.com/runs`
  const data = { path, type: 'comment', author: 'codex@ci', body }
  expect((await request.post(`${shared.append}/appends`, { data })).status()).toBe(201)
  await page.goto(`${shared.read}#${path}`)
  const { messages, show } = reader(page)
  await show('Messages')
  const link = messages.getByRole('link')
  await expect(link).not.toBeInViewport()
  await messages.focus()
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  await expect(link).toBeInViewport()
  await expect(messages.getByText('Step 1', { exact: true })).toBeInViewport()
})

it('a long file path fits the screen', async ({ page, shared, files }) => {
  const prefix = `${'nested-folder/'.repeat(17)}${it.info().repeatEachIndex}-`
  const long = `${prefix}${'x'.repeat(256 - prefix.length - 3)}.md`
  expect(long).toHaveLength(256)
  await files({ [named('short')]: '# Short', [long]: '# Long' })
  await page.goto(`${shared.read}#${encodeURIComponent(long)}`)
  await expect(page).toHaveTitle(new RegExp(`^${long.slice(0, 40)}`))
  await expect(badge(page)).toHaveText('Live')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    await page.evaluate(() => document.documentElement.clientWidth),
  )
  expect(Math.max(...(await sideways(page.locator('.rd-side, .rd-bar, .rd-main'))))).toBe(0)
})

// Agents name themselves, in up to 64 characters with nowhere to break, and a title or a body can
// be a path. Each wraps or is cut short, so nothing scrolls sideways.
it('long names and words stay inside their panels', async ({ page, request, shared, files }) => {
  const path = named('long-words')
  await files({ [path]: '# Queue' })
  const author = `agent@${'x'.repeat(58)}`
  const word = 'apps/worker/test/protocol.test.ts/'.repeat(4)
  const append = (data: Record<string, unknown>) =>
    request.post(`${shared.append}/appends`, { data: { path, author, ...data } })
  const added = await append({ type: 'task', body: `Fix ${word}` })
  const { entry } = zAppendResult.parse(await added.json())
  const claimed = await append({ type: 'claim', ref: entry.seq, body: `Taking ${word}` })
  expect(claimed.status()).toBe(201)
  await page.goto(`${shared.read}#${path}`)
  const { card, messages, show, thread } = reader(page)
  await expect(card(entry.seq)).toContainText('Taking')
  expect(Math.max(...(await sideways(page.locator('.cards, .card, .rd-side'))))).toBe(0)
  await show('Messages')
  await expect(messages).toContainText('Taking')
  expect(Math.max(...(await sideways(messages)))).toBe(0)
  await messages.getByRole('button', { name: /^Fix/ }).last().click()
  await expect(thread).toBeVisible()
  expect(Math.max(...(await sideways(page.locator('.thread, .thread .feed'))))).toBe(0)
})

it('a long log draws only what is near the screen', async ({
  page,
  request,
  shared,
  files,
  isMobile,
}) => {
  const path = named('long-log')
  await files({ [path]: '# Log' })
  const writer = await newLink(request, shared, 'a')
  const post = (type: 'task' | 'comment', i: number) =>
    request.post(`${writer.url}/appends`, {
      data: { path, type, author: `agent-${i % 2}@ci`, body: `${type} ${i}` },
    })
  for (let i = 1; i <= 45; i++) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    await post('task', i)
  }
  for (let i = 1; i <= 100; i++) {
    // oxlint-disable-next-line no-await-in-loop -- the log keeps the order they're sent in
    await post('comment', i)
  }
  await page.goto(`${shared.read}#${path}`)
  await expect(badge(page)).toHaveText('Live')
  const { column, messages, show } = reader(page)
  // The count is of every task. The rest are drawn as the column is scrolled, or on a phone, where
  // the columns share a scroll, when asked for.
  await expect(column('open').locator('.col-head')).toContainText('45')
  const cards = column('open').locator('.card')
  expect(await cards.count()).toBeLessThan(45)
  await cards.last().scrollIntoViewIfNeeded()
  if (isMobile) await column('open').getByRole('button', { name: 'Show more' }).click()
  await expect(cards).toHaveCount(45)

  await show('Messages')
  await expect(messages.getByText('comment 100', { exact: true })).toBeInViewport()
  expect(await messages.locator('.rows > li').count()).toBeLessThan(100)
  // Reading back isn't interrupted: what arrives waits behind a button.
  await expect(async () => {
    // On a phone it's the page that scrolls.
    await messages.evaluate((el) => {
      el.scrollTop = 0
      document.documentElement.scrollTop = 0
    })
    await expect(messages.getByRole('button', { name: 'task 1', exact: true })).toBeInViewport({
      timeout: 500,
    })
  }).toPass()
  const first = messages.getByRole('button', { name: 'task 1', exact: true })
  const before = await first.boundingBox()
  await post('comment', 101)
  await expect(page.getByRole('button', { name: '1 new message' })).toBeInViewport({
    timeout: 3_000,
  })
  expect((await first.boundingBox())?.y).toBeCloseTo(before?.y ?? 0, 0)
  // Nor is it lost by looking at something else.
  await show('Board')
  await show('Messages')
  await expect(first).toBeInViewport()
  await page.getByRole('button', { name: '1 new message' }).click()
  await expect(messages.getByText('comment 101', { exact: true })).toBeInViewport()
})

// Checking a chain only shows it matches itself. A head kept from an earlier visit is what shows
// that history was rewritten.
it('warns when the history no longer leads to the head it checked before', async ({
  page,
  shared,
  files,
}) => {
  const path = named('remembered')
  await files({ [path]: '# Brief' })
  const id = /\/r\/(wk_\w+)\./.exec(shared.read)?.[1] ?? ''
  await page.goto(`${shared.read}#${path}`)
  await expect(reader(page).checked).toHaveText(/ checked$/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  const kept = await page.evaluate((key) => localStorage.getItem(key), `mdplane-head:${id}`)
  expect(JSON.parse(kept ?? 'null')).toEqual({
    seq: expect.any(Number),
    hash: expect.stringMatching(/^[0-9a-f]{64}$/),
  })

  // As the history would look to this browser after a rewrite of entry #1.
  await page.evaluate(
    ([key, head]) => localStorage.setItem(key, head),
    [`mdplane-head:${id}`, JSON.stringify({ seq: 1, hash: '0'.repeat(64) })],
  )
  await page.reload()
  await expect(reader(page).checked).toHaveText('History changed at #1')
  await expect(page.getByRole('alert')).toContainText(
    "History changed at #1. Entry #1 isn't the one this browser checked on an earlier visit",
  )
  await expectAccessible(page)
})
