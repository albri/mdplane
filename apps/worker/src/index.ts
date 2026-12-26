import {
  type Health,
  type HealthCheck,
  type LogPage,
  renderBrief,
  renderFile,
  renderInstructions,
  renderLog,
  renderSearch,
  renderStart,
  renderTask,
  renderTaskInstructions,
  type Tier,
  zAppendRequest,
  zCreateLinkRequest,
  zCreateWorkspaceRequest,
  zEntryBody,
  zFileBody,
  zFilePath,
  zGetWorkspaceQuery,
  zIdempotencyKey,
  zIfNoneMatch,
  zLinkId,
  zLiveQuery,
  zPushSubscription,
  zReadFileQuery,
  zReadLogQuery,
  zSearchQuery,
  zSeq,
  zTier,
} from '@mdplane/contract'
import { type Context, Hono } from 'hono'
import {
  clientAddress,
  invalid,
  invalidFrom,
  negotiate,
  notFound,
  paused,
  problem,
  rateLimited,
  readBody,
  tooLarge,
} from './http.ts'
import { hashSecret, linkUrl, newLinkId, newSecret, newWorkspaceId, parseLink } from './keys.ts'
import { isPushService, isUsable } from './push.ts'
import { type Auth, lifetimeMs, LIMITS, type Result, Workspace } from './workspace.ts'

export { Quota } from './quota.ts'
export { Workspace }

type App = { Bindings: Env }
type Keyed = {
  workspaceId: string
  auth: Auth
  stub: DurableObjectStub<Workspace>
}

const ALL = zTier.options
const APPEND: readonly Tier[] = ['a', 'w']
const WRITE: readonly Tier[] = ['w']

const FILE_LIMIT = zFileBody.maxLength ?? 0
const JSON_LIMIT = 65_536
const ENTRY_BODY_LIMIT = zEntryBody.maxLength ?? 0
const MAX_WAIT_SECONDS = 25

const app = new Hono<App>()

// Pages load nothing from other origins, so a capability URL can't leak to one, and only lit-html
// may turn strings into HTML. `service-worker` names the one script that isn't part of a page. The
// static pages get the same headers from the site's _headers file.
const PAGE_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types lit-html service-worker",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
}

// What a browser gets in place of problem JSON.
const ERROR_PAGES: Partial<Record<number, string>> = { 404: '/404', 500: '/500' }

async function htmlPage(c: Context<App>, path: string, status: number): Promise<Response> {
  const asset = await c.env.ASSETS.fetch(new URL(path, c.req.url))
  return new Response(asset.body, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

// Capability URLs must not leak through caches, the Referer header or search engines.
app.use(async (c, next) => {
  await next()
  if (c.res.status === 101) return
  // It is the same page for every 404, so it says no more than the JSON does.
  const page = ERROR_PAGES[c.res.status]
  if (
    page &&
    negotiate(c.req.header('Accept'), ['application/problem+json', 'text/html']) === 'text/html'
  ) {
    c.res = await htmlPage(c, page, c.res.status)
  }
  // The root holds no key, so it is cached and indexed like any other page.
  if (c.req.path !== '/') {
    c.res.headers.set('Cache-Control', 'no-store')
    c.res.headers.set('X-Robots-Tag', 'noindex')
  }
  c.res.headers.set('Referrer-Policy', 'no-referrer')
  c.res.headers.set('X-Content-Type-Options', 'nosniff')
  // A browser that never tries plain HTTP never sends a key in the clear.
  c.res.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  if (c.res.headers.get('Content-Type')?.startsWith('text/html')) {
    for (const [name, value] of Object.entries(PAGE_HEADERS)) c.res.headers.set(name, value)
  }
})

app.notFound(() => notFound())

app.onError((error) => {
  // Never log the request URL: it holds the key.
  console.error(error)
  return problem({ status: 500, code: 'internal_error' })
})

// Query strings are text; the contract's schemas expect numbers for these.
const INTEGER_PARAMS = new Set(['after', 'limit', 'at'])
// Digits alone, since Number() reads 0x10 and 1e2 too.
const integer = (text: string) => (/^\d{1,15}$/.test(text) ? Number(text) : text)
function query(c: Context<App>): Record<string, string | string[] | number> {
  const out: Record<string, string | string[] | number> = {}
  for (const [name, value] of Object.entries(c.req.query())) {
    if (name === 'type') out[name] = value.split(',')
    else out[name] = INTEGER_PARAMS.has(name) ? integer(value) : value
  }
  return out
}

// JSON can escape half of a surrogate pair, which UTF-8 can't hold. SQLite would keep replacement
// characters in its place, so an entry read back would no longer match the hash it was sealed with.
const LONE_SURROGATE = /\p{Cs}/u
class IllFormed extends Error {}
const wellFormed = (_key: string, value: unknown) => {
  if (typeof value === 'string' && LONE_SURROGATE.test(value)) throw new IllFormed()
  return value
}

async function readJson(c: Context<App>): Promise<{ value: unknown } | Response> {
  const text = await readBody(c.req.raw, JSON_LIMIT)
  if (text === null) return tooLarge(JSON_LIMIT)
  if (text.trim() === '') return { value: undefined }
  try {
    return { value: JSON.parse(text, wellFormed) }
  } catch (error) {
    if (error instanceof IllFormed) return invalid('The body has text that isn’t valid Unicode.')
    return invalid('The body is not valid JSON.')
  }
}

function respond<T>(
  result: Result<T>,
  send: (value: T) => Response | Promise<Response>,
): Response | Promise<Response> {
  if (!result.ok) {
    const failure = result.problem
    if (failure.status === 404) return notFound()
    const wait = failure.status === 429 ? failure.retryAfterMs : undefined
    return problem(failure, wait ? { 'Retry-After': String(Math.ceil(wait / 1000)) } : {})
  }
  return send(result.value)
}

const address = (c: Context<App>) => clientAddress(c.req.header('CF-Connecting-IP'))

// Resolves the link in the URL to its workspace. A malformed key, or a tier the route doesn't
// accept, gets the same 404 as a wrong key. Both limits come before the workspace is asked, so
// whether they refuse a request says nothing about its key.
function keyed(
  tiers: readonly Tier[],
  handler: (c: Context<App>, link: Keyed) => Promise<Response>,
) {
  return async (c: Context<App>) => {
    if (!(await c.env.ADDRESS_LIMITER.limit({ key: address(c) })).success) return rateLimited()
    const parsed = parseLink(c.req.param('tier') ?? '', c.req.param('key') ?? '', tiers)
    if (!parsed) return notFound()
    const secretHash = await hashSecret(parsed.secret)
    const { success } = await c.env.LINK_LIMITER.limit({ key: secretHash })
    if (!success) return rateLimited()
    return handler(c, {
      workspaceId: parsed.workspaceId,
      auth: { tier: parsed.tier, secretHash },
      stub: c.env.WORKSPACES.getByName(parsed.workspaceId),
    })
  }
}

const secondsUntilTomorrow = () => {
  const now = new Date()
  return Math.ceil(
    (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime()) /
      1000,
  )
}

// Link previews accept anything, as an agent's HTTP client does, but they need the page's meta tags.
const LINK_PREVIEWS =
  /facebookexternalhit|linkedinbot|slackbot|twitterbot|discordbot|whatsapp|telegrambot|skypeuripreview|embedly/i

// Where an agent with no link starts. Browsers and link previews get the landing page instead.
app.get('/', async (c) => {
  const headers = {
    Vary: 'Accept, User-Agent',
    // RFC 8631: where a tool that has only this address finds the contract.
    Link: '</openapi.yaml>; rel="service-desc"',
  }
  const page =
    negotiate(c.req.header('Accept'), ['text/markdown', 'text/html']) === 'text/html' ||
    LINK_PREVIEWS.test(c.req.header('User-Agent') ?? '')
  if (page) {
    // The request goes on as it came, so a revalidation still gets a 304.
    const asset = await c.env.ASSETS.fetch(c.req.raw)
    const response = new Response(asset.body, asset)
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
    return response
  }
  return c.body(renderStart(new URL(c.req.url).origin), 200, {
    ...headers,
    'Content-Type': 'text/markdown; charset=utf-8',
  })
})

app.post('/workspaces', async (c) => {
  if (c.env.CREATE_ENABLED !== 'true') return paused('Creating workspaces is switched off for now.')
  if (!(await c.env.CREATE_LIMITER.limit({ key: address(c) })).success) return rateLimited()
  const body = await readJson(c)
  if (body instanceof Response) return body
  const parsed = zCreateWorkspaceRequest.safeParse(body.value ?? {})
  if (!parsed.success) return invalidFrom(parsed.error)
  // The daily count is the ceiling on what workspaces can cost, so only a create that is about
  // to happen takes from it.
  const daily = Number(c.env.CREATE_DAILY_LIMIT)
  if (daily > 0) {
    const today = new Date().toISOString().slice(0, 10)
    if (!(await c.env.QUOTA.getByName('creates').take(today, daily))) {
      return paused(
        'mdplane has made as many workspaces as it will today. Try again after midnight UTC.',
        secondsUntilTomorrow(),
      )
    }
  }

  const id = newWorkspaceId()
  const lifetime = lifetimeMs(c.env)
  const expiresAt = lifetime === null ? null : new Date(Date.now() + lifetime).toISOString()
  const links = await Promise.all(
    ALL.map(async (tier) => {
      const secret = newSecret()
      return { id: newLinkId(), tier, folder: null, secret, secretHash: await hashSecret(secret) }
    }),
  )
  await c.env.WORKSPACES.getByName(id).create({
    id,
    name: parsed.data.name ?? null,
    expiresAt,
    links: links.map(({ id: linkId, tier, folder, secretHash }) => ({
      id: linkId,
      tier,
      folder,
      name: null,
      secretHash,
    })),
  })
  const { origin } = new URL(c.req.url)
  const [read, append, write] = links.map((link) => linkUrl(origin, link.tier, id, link.secret))
  return c.json(
    { id, name: parsed.data.name ?? null, expiresAt, links: { read, append, write } },
    201,
  )
})

// The path holds no key, so saying that only POST works gives nothing away.
app.all('/workspaces', () =>
  problem({ status: 405, code: 'method_not_allowed' }, { Allow: 'POST' }),
)

const CHECK_TIMEOUT_MS = 3000
const HEALTH_FRESH_MS = 10_000

// Reads from the object that counts creates, without taking one or touching a workspace. A check
// that fails says only how, since an error's message could name a host.
async function checkObjects(env: Env): Promise<HealthCheck> {
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), CHECK_TIMEOUT_MS)
  })
  try {
    const read = env.QUOTA.getByName('creates').ping()
    if ((await Promise.race([read, timedOut])) === 'timeout') {
      return { status: 'down', error: 'timeout' }
    }
    return { status: 'ok', latencyMs: Date.now() - started }
  } catch (error) {
    console.error(error)
    return { status: 'down', error: 'unavailable' }
  } finally {
    clearTimeout(timer)
  }
}

async function checkHealth(env: Env): Promise<Health> {
  const objects = await checkObjects(env)
  return {
    status: objects.status === 'ok' ? 'ok' : 'degraded',
    service: 'mdplane',
    environment: env.ENVIRONMENT,
    version: env.CF_VERSION_METADATA.id,
    timestamp: new Date().toISOString(),
    checks: { objects },
  }
}

// Anyone may ask, so each isolate shares one answer for 10 seconds, and asking often costs at most
// one read every 10 seconds.
let shared: { at: number; answer: Promise<Health> } | undefined

app.get('/api/health', async (c) => {
  const now = Date.now()
  if (!shared || now - shared.at >= HEALTH_FRESH_MS) {
    shared = { at: now, answer: checkHealth(c.env) }
    // Other requests wait on this request's check, so it has to finish even if this request's
    // client goes away.
    c.executionCtx.waitUntil(shared.answer)
  }
  const health = await shared.answer
  return c.json(health, health.status === 'ok' ? 200 : 503)
})

app.get(
  '/:tier/:key',
  keyed(ALL, async (c, { stub, auth }) => {
    const q = zGetWorkspaceQuery.safeParse(query(c))
    if (!q.success) return invalidFrom(q.error)
    const { label } = q.data
    const type = negotiate(c.req.header('Accept'), [
      'text/markdown',
      'application/json',
      'text/html',
    ])
    // Only the markdown overview shows tasks.
    const result = await stub.overview(auth, { tasks: type === 'text/markdown', label })
    return respond(result, ({ workspace, tasks, counts, thread }) => {
      const headers = { ETag: `"${workspace.head.hash}"`, Vary: 'Accept' }
      if (type === 'application/json') return c.json(workspace, 200, headers)
      // The reader is the same page for every link; it reads the key from its own URL. It draws the
      // whole log, which a link to one task doesn't get, so a browser shows that one's text.
      if (type === 'text/html') {
        return thread
          ? c.text(renderTaskInstructions(thread), 200, headers)
          : htmlPage(c, '/reader', 200)
      }
      const text = thread
        ? renderTaskInstructions(thread)
        : renderInstructions(workspace, tasks, counts, label)
      return c.body(text, 200, { ...headers, 'Content-Type': 'text/markdown; charset=utf-8' })
    })
  }),
)

app.get(
  '/:tier/:key/files/:path{.+}',
  keyed(ALL, async (c, { stub, auth }) => {
    const path = zFilePath.safeParse(c.req.param('path'))
    if (!path.success) return invalidFrom(path.error)
    const q = zReadFileQuery.safeParse(query(c))
    if (!q.success) return invalidFrom(q.error)
    const result = await stub.readFile(auth, path.data, q.data)
    const alone = result.ok && result.alone
    return respond(result, (view) => {
      const headers = { ETag: `"${view.contentHash}"`, Vary: 'Accept' }
      const type = negotiate(c.req.header('Accept'), ['text/markdown', 'application/json'])
      if (type === 'application/json') return c.json(view, 200, headers)
      return c.body(alone ? renderBrief(view) : renderFile(view, auth.tier, q.data.label), 200, {
        ...headers,
        'Content-Type': 'text/markdown; charset=utf-8',
      })
    })
  }),
)

app.put(
  '/:tier/:key/files/:path{.+}',
  keyed(WRITE, async (c, { stub, auth }) => {
    const path = zFilePath.safeParse(c.req.param('path'))
    if (!path.success) return invalidFrom(path.error)
    const ifNoneMatch = c.req.header('If-None-Match')
    if (ifNoneMatch !== undefined && !zIfNoneMatch.safeParse(ifNoneMatch).success) {
      return invalid('If-None-Match only accepts *.')
    }
    const body = await readBody(c.req.raw, FILE_LIMIT)
    if (body === null) return tooLarge(FILE_LIMIT)
    const result = await stub.writeFile(auth, path.data, body, {
      ifMatch: c.req.header('If-Match'),
      ifNoneMatch,
    })
    if (!result.ok) return respond(result, () => notFound())
    const { value, created } = result
    return c.json(value, created ? 201 : 200, { ETag: `"${value.entry.contentHash}"` })
  }),
)

app.delete(
  '/:tier/:key/files/:path{.+}',
  keyed(WRITE, async (c, { stub, auth }) => {
    const path = zFilePath.safeParse(c.req.param('path'))
    if (!path.success) return invalidFrom(path.error)
    const result = await stub.deleteFile(auth, path.data, c.req.header('If-Match'))
    return respond(result, (value) => c.json(value))
  }),
)

app.get(
  '/:tier/:key/tasks/:seq',
  keyed(ALL, async (c, { stub, auth }) => {
    const seq = zSeq.safeParse(integer(c.req.param('seq') ?? ''))
    if (!seq.success) return invalidFrom(seq.error)
    const result = await stub.readTask(auth, seq.data)
    const alone = result.ok && result.alone
    return respond(result, (thread) => {
      const headers = { ETag: `"${thread.head.hash}"`, Vary: 'Accept' }
      const type = negotiate(c.req.header('Accept'), ['text/markdown', 'application/json'])
      if (type === 'application/json') return c.json(thread, 200, headers)
      return c.body(renderTask(thread, alone), 200, {
        ...headers,
        'Content-Type': 'text/markdown; charset=utf-8',
      })
    })
  }),
)

app.post(
  '/:tier/:key/appends',
  keyed(APPEND, async (c, { stub, auth }) => {
    const key = c.req.header('Idempotency-Key')
    if (key !== undefined && !zIdempotencyKey.safeParse(key).success) {
      return invalid('Idempotency-Key must be 1 to 128 characters.')
    }
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = zAppendRequest.safeParse(body.value)
    if (!parsed.success) {
      const tooBig = parsed.error.issues.some(
        (issue) => issue.code === 'too_big' && issue.path.join('.') === 'body',
      )
      return tooBig ? tooLarge(ENTRY_BODY_LIMIT, 'characters') : invalidFrom(parsed.error)
    }
    const result = await stub.append(auth, parsed.data, key ?? null)
    if (!result.ok) return respond(result, () => notFound())
    const headers: Record<string, string> = result.replayed ? { 'Idempotent-Replayed': 'true' } : {}
    return c.json(result.value, 201, headers)
  }),
)

// Asks the workspace for a WebSocket, with the link already checked and parsed into headers.
function upgrade(link: Keyed, path: string, params: Record<string, string>): Promise<Response> {
  return link.stub.fetch(
    new Request(`https://workspace${path}?${new URLSearchParams(params).toString()}`, {
      headers: {
        Upgrade: 'websocket',
        'x-mdplane-tier': link.auth.tier,
        'x-mdplane-secret-hash': link.auth.secretHash,
      },
    }),
  )
}

// The workspace sends the page as it stands, then a page for each new entry. The first page with
// an entry is the answer, or else the last page when the wait is up. Null means the workspace
// closed the socket without one: the link was revoked, the workspace expired or the object
// restarted.
function nextPage(socket: WebSocket, ms: number): Promise<LogPage | null> {
  return new Promise((resolve) => {
    let latest: LogPage | null = null
    const finish = (page: LogPage | null) => {
      clearTimeout(timer)
      if (socket.readyState === WebSocket.OPEN) socket.close(1000, 'Done')
      resolve(page)
    }
    const timer = setTimeout(() => finish(latest), ms)
    socket.addEventListener('message', (event) => {
      const page: LogPage = JSON.parse(String(event.data))
      latest = page
      if (page.entries.length > 0) finish(page)
    })
    socket.addEventListener('close', () => finish(null))
    socket.addEventListener('error', () => finish(null))
    socket.accept()
  })
}

// JSON comes first, so whoever sends no Accept, or takes anything, gets what they always did.
const asksForMarkdown = (c: Context<App>) =>
  negotiate(c.req.header('Accept'), ['application/json', 'text/markdown']) === 'text/markdown'

app.get(
  '/:tier/:key/now',
  keyed(ALL, async (c, { stub, auth }) =>
    respond(await stub.now(auth), (now) =>
      now === null ? c.body(null, 204) : c.json(now, 200, { ETag: `"${now.head.hash}"` }),
    ),
  ),
)

app.get(
  '/:tier/:key/log',
  keyed(ALL, async (c, link) => {
    const q = zReadLogQuery.safeParse(query(c))
    if (!q.success) return invalidFrom(q.error)
    // RFC 7240: a preference that can't be read is ignored, not rejected.
    const asked = Number(/(?:^|[;,]\s*)wait=(\d+)/i.exec(c.req.header('Prefer') ?? '')?.[1] ?? 0)
    const wait = Math.min(asked, MAX_WAIT_SECONDS)
    const send = (page: LogPage, waited: boolean) => {
      const headers = {
        ETag: `"${page.head.hash}"`,
        Vary: 'Accept',
        ...(waited ? { 'Preference-Applied': `wait=${wait}` } : {}),
      }
      if (!asksForMarkdown(c)) return c.json(page, 200, headers)
      return c.body(renderLog(page, q.data.path), 200, {
        ...headers,
        'Content-Type': 'text/markdown; charset=utf-8',
      })
    }
    if (wait <= 0) return respond(await link.stub.readLog(link.auth, q.data), (p) => send(p, false))

    const { after, limit, path, type, except } = q.data
    const opened = await upgrade(link, '/wait', {
      after: String(after),
      limit: String(limit),
      wait: String(wait),
      ...(path ? { path } : {}),
      ...(type ? { type: type.join() } : {}),
      ...(except ? { except } : {}),
    })
    if (opened.status === 200) return send(await opened.json<LogPage>(), false)
    if (opened.status === 429) {
      return problem(
        {
          status: 429,
          code: 'rate_limited',
          detail: `At most ${LIMITS.polls} requests can wait on a workspace at once. Try again shortly, or follow it over /live.`,
        },
        // As often as one that waits comes back, or a crowd of them would use up the link's requests.
        { 'Retry-After': String(wait) },
      )
    }
    if (opened.status !== 101 || !opened.webSocket) return notFound()
    const page = await nextPage(opened.webSocket, wait * 1000)
    if (page) return send(page, true)
    // Asking again checks the link again, so a revoked link or an expired workspace gets the 404.
    return respond(await link.stub.readLog(link.auth, q.data), (p) => send(p, true))
  }),
)

app.get(
  '/:tier/:key/search',
  keyed(ALL, async (c, { stub, auth }) => {
    const q = zSearchQuery.safeParse(query(c))
    if (!q.success) return invalidFrom(q.error)
    const result = await stub.search(auth, q.data)
    return respond(result, (value) => {
      const headers = { Vary: 'Accept' }
      if (!asksForMarkdown(c)) return c.json(value, 200, headers)
      return c.body(renderSearch(value), 200, {
        ...headers,
        'Content-Type': 'text/markdown; charset=utf-8',
      })
    })
  }),
)

app.get(
  '/:tier/:key/live',
  keyed(ALL, async (c, link) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return problem({
        status: 426,
        code: 'upgrade_required',
        detail: 'Connect with a WebSocket client, or read the log with Prefer: wait=25.',
      })
    }
    const q = zLiveQuery.safeParse(query(c))
    if (!q.success) return invalidFrom(q.error)
    const response = await upgrade(link, '/live', { after: String(q.data.after) })
    if (response.status === 101) return response
    if (response.status !== 429) return notFound()
    return problem(
      {
        status: 429,
        code: 'rate_limited',
        detail: `A workspace takes at most ${LIMITS.sockets} live connections at once.`,
      },
      { 'Retry-After': '60' },
    )
  }),
)

app.post(
  '/:tier/:key/push',
  keyed(ALL, async (c, { stub, auth }) => {
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = zPushSubscription.safeParse(body.value)
    if (!parsed.success) return invalidFrom(parsed.error)
    const { greet = false, ...subscription } = parsed.data
    if (!isPushService(subscription.endpoint)) {
      return invalid('endpoint: must be a push service of Google, Mozilla, Apple or Microsoft.')
    }
    if (!isUsable(subscription)) return invalid('keys.p256dh: must be a point on the P-256 curve.')
    const result = await stub.subscribe(auth, subscription, greet)
    return respond(result, () => c.body(null, 204))
  }),
)

app.get(
  '/:tier/:key/links',
  keyed(WRITE, async (c, { stub, auth }) => {
    const result = await stub.listLinks(auth)
    return respond(result, (value) => c.json(value))
  }),
)

app.post(
  '/:tier/:key/links',
  keyed(WRITE, async (c, { stub, auth, workspaceId }) => {
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = zCreateLinkRequest.safeParse(body.value)
    if (!parsed.success) return invalidFrom(parsed.error)
    const { tier, folder = null, name = null, task } = parsed.data
    const secret = newSecret()
    const request = { id: newLinkId(), tier, folder, name, secretHash: await hashSecret(secret) }
    const result =
      task === undefined
        ? await stub.createLink(auth, request)
        : await stub.createTaskLink(auth, { ...request, task })
    const { origin } = new URL(c.req.url)
    return respond(result, (link) =>
      c.json({ link, url: linkUrl(origin, link.tier, workspaceId, secret) }, 201),
    )
  }),
)

app.delete(
  '/:tier/:key/links/:linkId',
  keyed(WRITE, async (c, { stub, auth }) => {
    const linkId = zLinkId.safeParse(c.req.param('linkId'))
    if (!linkId.success) return notFound()
    const result = await stub.revokeLink(auth, linkId.data)
    return respond(result, () => c.body(null, 204))
  }),
)

export default app
