import {
  type AppendRequest,
  type AppendResult,
  type Entry,
  type FileView,
  type LiveClose,
  type LogItem,
  type LogPage,
  MORE_BACKLOG,
  type Now,
  type Problem,
  type Tier,
  type Workspace,
} from '@mdplane/contract/core'
import type { BodySource, LiveStatus } from './model.ts'

export type LinkInfo = { base: string; tier: Tier; workspaceId: string }

const LINK = /^\/([raw])\/(wk_[A-Za-z0-9]{12})\.[A-Za-z0-9]{32}\/?$/

export function parseLink(url: string): LinkInfo | null {
  const { origin, pathname } = new URL(url)
  const match = LINK.exec(pathname)
  const tier = (['r', 'a', 'w'] as const).find((t) => t === match?.[1])
  if (!match?.[2] || !tier) return null
  return { base: `${origin}${pathname.replace(/\/$/, '')}`, tier, workspaceId: match[2] }
}

export class ApiError extends Error {
  readonly status: number
  readonly problem: Problem | null
  // From Retry-After, when the server says how long to wait.
  readonly retryAfterMs: number | null
  constructor(status: number, problem: Problem | null, retryAfterMs: number | null = null) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`)
    this.status = status
    this.problem = problem
    this.retryAfterMs = retryAfterMs
  }
}

async function send<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const problem: Problem | null = await response.json().catch(() => null)
    const seconds = Number(response.headers.get('Retry-After'))
    throw new ApiError(response.status, problem, seconds > 0 ? seconds * 1000 : null)
  }
  return response.json()
}

export const isGone = (error: unknown) => error instanceof ApiError && error.status === 404
export const isRateLimited = (error: unknown) => error instanceof ApiError && error.status === 429

// Why an answer didn't get through. Someone else can answer or take the task while it's being written,
// or have a link with this name on it. Refusals share their statuses, so it goes by the code.
export function unansweredBecause(error: unknown): string {
  switch (error instanceof ApiError ? error.problem?.code : null) {
    case 'task_closed':
    case 'not_stuck':
      return 'Someone else has answered this.'
    case 'task_claimed':
      return 'Someone else has taken this on.'
    case 'wrong_author':
      return 'That name has a link of its own. Open that link, or use another name.'
    default:
      return "Couldn't send it. Check your connection and try again."
  }
}

const JSON_ACCEPT = { Accept: 'application/json' }

export const getWorkspace = (base: string) => send<Workspace>(base, { headers: JSON_ACCEPT })

// The most the server puts on a page. A busy job's entries come to about 320 bytes of text each, so
// a page this long still fits the 512 KiB that one carries.
export const LOG_PAGE = 1500

// Reads the log up to the head its first page reports. Later entries are the live stream's to
// deliver, from the last one read. After its first page it waits for `ready`.
export async function readLog(
  base: string,
  after = 0,
  ready?: Promise<unknown>,
): Promise<LogItem[]> {
  const read = (from: number, limit = LOG_PAGE) =>
    send<LogPage>(`${base}/log?after=${from}&limit=${limit}`)
  // Reads up to `to`, carrying on from a page already fetched. A page can stop short of its
  // limit to keep its size down, so its cursor says where the next one starts.
  const span = async (page: LogPage, to: number): Promise<LogItem[]> => {
    const items = [...page.entries]
    let { cursor } = page
    while (cursor < to && page.entries.length > 0) {
      // oxlint-disable-next-line no-await-in-loop -- each page starts where the last one ended
      page = await read(cursor, Math.min(LOG_PAGE, to - cursor))
      items.push(...page.entries)
      cursor = page.cursor
    }
    return items
  }
  const first = await read(after)
  if (first.cursor < first.head.seq) await ready
  const head = first.head.seq
  // Sequence numbers run without gaps and a link sees every one of them, so the log splits into
  // spans that are all read at once. On a slow connection a long log then takes the time its bytes
  // do, rather than a round trip for every page.
  const starts: number[] = []
  for (let from = after + LOG_PAGE; from < head; from += LOG_PAGE) starts.push(from)
  const ends = [...starts, head]
  const spans = await Promise.all([
    span(first, ends[0] ?? head),
    ...starts.map(async (from, i) => {
      const to = ends[i + 1] ?? head
      return span(await read(from, Math.min(LOG_PAGE, to - from)), to)
    }),
  ])
  const items = spans.flat()
  if (items.every((item, i) => item.seq === after + i + 1)) return items
  // Should the spans not join up, the log is read again in order.
  return span(first, head)
}

// What a page can show before it has the log, or null when the server hasn't got that to give.
export async function getNow(base: string): Promise<Now | null> {
  const response = await fetch(`${base}/now`)
  return response.status === 200 ? response.json() : null
}

export const readFile = (base: string, path: string, at?: number) =>
  send<FileView>(`${base}/files/${path}${at === undefined ? '' : `?at=${at}`}`, {
    headers: JSON_ACCEPT,
  })

// Bodies a reader fetches at once. Each link may make 300 requests a minute, and a reader going
// through hundreds of versions shouldn't spend them all on ones it has passed.
const BODY_CONCURRENCY = 4
// Bodies waiting their turn. The newest request goes first and the oldest is dropped, since a
// reader that has moved on will ask again if it comes back.
const BODY_QUEUE = 8
const BODY_ATTEMPTS = 3

type Pending = { write: Entry; attempts: number }

// Fetches a write's body when a reader needs it, by reading the file as it was at that entry,
// and keeps it for as long as the workspace is open. A write entry carries only its body's hash.
export class Bodies implements BodySource {
  readonly cache = new Map<string, string>()
  private readonly base: string
  private readonly changed: () => void
  private queue: Pending[] = []
  private readonly loading = new Set<string>()
  // Failed once or twice and waiting to try again, which asking again doesn't hurry.
  private readonly waiting = new Set<string>()
  private readonly attempts = new Map<string, number>()
  private readonly failed = new Map<string, string>()
  // While the link is rate limited, nothing is fetched until this time.
  private waitUntil = 0
  private timer: number | undefined
  private stopped = false

  constructor(base: string, changed: () => void) {
    this.base = base
    this.changed = changed
  }

  want(write: Entry): void {
    const hash = write.contentHash
    if (!hash || this.stopped || this.cache.has(hash) || this.loading.has(hash)) return
    if (this.waiting.has(hash) || this.failed.has(hash)) return
    this.queue = [
      { write, attempts: this.attempts.get(hash) ?? 0 },
      ...this.queue.filter((p) => p.write.contentHash !== hash),
    ].slice(0, BODY_QUEUE)
    this.pump()
  }

  retry(write: Entry): void {
    if (!write.contentHash) return
    this.failed.delete(write.contentHash)
    this.attempts.delete(write.contentHash)
    this.want(write)
    this.changed()
  }

  problem(write: Entry): { message: string; retry: boolean } | null {
    const hash = write.contentHash
    if (!hash || this.cache.has(hash)) return null
    const failed = this.failed.get(hash)
    if (failed) return { message: failed, retry: true }
    if (Date.now() < this.waitUntil) {
      return {
        message: 'Too many requests on this link for now. This version loads in a minute.',
        retry: false,
      }
    }
    return null
  }

  stop(): void {
    this.stopped = true
    this.queue = []
    window.clearTimeout(this.timer)
  }

  private pump(): void {
    const wait = this.waitUntil - Date.now()
    if (wait > 0) {
      window.clearTimeout(this.timer)
      this.timer = window.setTimeout(() => this.pump(), wait)
      return
    }
    while (!this.stopped && this.loading.size < BODY_CONCURRENCY) {
      const next = this.queue.shift()
      if (!next) return
      void this.fetch(next)
    }
  }

  private async fetch({ write, attempts }: Pending): Promise<void> {
    const hash = write.contentHash ?? ''
    this.loading.add(hash)
    try {
      const view = await readFile(this.base, write.path, write.seq)
      this.cache.set(hash, view.body)
    } catch (error) {
      if (this.stopped) return
      if (isRateLimited(error)) {
        // Waiting out the limit costs nothing; retrying early only spends the next minute's share.
        const after = error instanceof ApiError ? error.retryAfterMs : null
        this.waitUntil = Date.now() + Math.min(after ?? 60_000, 60_000)
        this.queue.unshift({ write, attempts })
      } else if (attempts + 1 < BODY_ATTEMPTS) {
        this.attempts.set(hash, attempts + 1)
        this.waiting.add(hash)
        window.setTimeout(
          () => {
            this.waiting.delete(hash)
            this.want(write)
          },
          1000 * 2 ** attempts,
        )
      } else {
        this.failed.set(
          hash,
          isGone(error)
            ? "This link can't load this version any more."
            : "Couldn't load this version.",
        )
      }
    } finally {
      this.loading.delete(hash)
      if (!this.stopped) {
        this.changed()
        this.pump()
      }
    }
  }
}

// Streams new log items, reconnecting from the last one seen so nothing is missed or repeated.
// It ends on its own only when the link stops working, because it was revoked or its workspace
// expired.
export function follow(
  base: string,
  after: number,
  { onItem, onStatus }: { onItem: (item: LogItem) => void; onStatus: (status: LiveStatus) => void },
): () => void {
  let last = after
  let socket: WebSocket | null = null
  let timer: number | undefined
  let stopped = false
  let delay = 1000
  // Handshakes that failed in a row. A refused upgrade, even a 404, reaches the browser only as
  // a close with code 1006, so whether the link still works has to be asked separately.
  let refused = 0
  let status: LiveStatus | null = null
  const set = (next: LiveStatus) => {
    if (next === status) return
    status = next
    onStatus(next)
  }

  const stop = () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('online', reconnect)
    window.removeEventListener('offline', lost)
    socket?.close()
    socket = null
  }

  const retry = () => {
    set('reconnecting')
    window.clearTimeout(timer)
    // Offline, nothing can connect; the online event tries again straight away.
    if (!navigator.onLine) return
    timer = window.setTimeout(connect, delay)
    delay = Math.min(delay * 2, 30_000)
  }

  // Only a 404 says the link is gone. Anything else, like being offline or rate limited, is
  // worth retrying.
  const check = async () => {
    set('reconnecting')
    const gone = await getWorkspace(base).then(() => false, isGone)
    if (stopped) return
    if (gone) {
      stop()
      set('ended')
    } else if (!socket) {
      // Unless coming back online has already reconnected.
      retry()
    }
  }

  function connect(): void {
    if (stopped) return
    window.clearTimeout(timer)
    let opened = false
    const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/live?after=${last}`)
    socket = ws
    ws.addEventListener('open', () => {
      opened = true
      refused = 0
      delay = 1000
      set('live')
    })
    const closed = (code: number) => {
      // A socket replaced by a reconnect, or already closed by its notice, has nothing more to say.
      if (stopped || socket !== ws) return
      socket = null
      // The server sends one page of backlog per connection, and says when there is more.
      if (code === MORE_BACKLOG) connect()
      // 1008 means the link was revoked or the workspace expired.
      else if (code === 1008 || (!opened && ++refused >= 2)) void check()
      else retry()
    }
    ws.addEventListener('message', (event) => {
      const message: LogItem | LiveClose = JSON.parse(String(event.data))
      // Some browsers report the close itself seconds late, so the notice before it is acted on.
      if ('close' in message) return closed(message.close.code)
      if (message.seq <= last) return
      last = message.seq
      onItem(message)
    })
    ws.addEventListener('close', (event) => closed(event.code))
  }

  // Back online, the old socket may be half dead, so start a new one now rather than wait it out.
  function reconnect(): void {
    if (stopped) return
    const old = socket
    socket = null
    old?.close()
    delay = 1000
    set('reconnecting')
    connect()
  }

  function lost(): void {
    if (!stopped) set('reconnecting')
  }

  window.addEventListener('online', reconnect)
  window.addEventListener('offline', lost)
  set('connecting')
  connect()
  return stop
}

// Adds an entry to the log. The key lets the browser send it again without adding it twice.
export const append = (base: string, entry: AppendRequest) =>
  send<AppendResult>(`${base}/appends`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: JSON.stringify(entry),
  })

// `greet` has the server send a first message now.
export async function subscribe(
  base: string,
  subscription: PushSubscription,
  greet: boolean,
): Promise<void> {
  const response = await fetch(`${base}/push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...subscription.toJSON(), greet }),
  })
  if (!response.ok) throw new ApiError(response.status, null)
}
