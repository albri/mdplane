// Keeps a reader in step with a real workspace: loads its log, then hands on each new entry from
// the live stream in order. Bodies load when the reader asks for them.
import type { LogItem, Now } from '@mdplane/contract/core'
import {
  append,
  Bodies,
  follow,
  getNow,
  getWorkspace,
  isGone,
  type LinkInfo,
  LOG_PAGE,
  readLog,
  unansweredBecause,
} from './api.ts'
import type { LiveStatus, Task } from './model.ts'
import { notifier } from './notifier.ts'
import { onSwitched, startPush } from './notify.ts'
import { pushFor } from './push.ts'
import { notificationsRow } from './reader/notifications.ts'
import type { Reader } from './reader/reader.ts'
import { forgetLink } from './saved-links.ts'
import { Opening } from './opening.ts'

// How often a live reader redraws with nothing new to show, for the ages on its cards, and looks for
// news. An agent that finishes a task often adds the next one, and by then it usually has.
const REFRESH = 15_000

type Options = {
  scope?: string
  onStatus?: (status: LiveStatus) => void
}

// Resolves once the reader shows the workspace, with a way to stop following it.
export async function watch(
  { base, tier, workspaceId }: LinkInfo,
  reader: Reader,
  { scope, onStatus }: Options = {},
): Promise<{ name: string; stop: () => void }> {
  // Not every browser lets a page keep anything, and then there is no link to forget.
  const forget = () => void forgetLink(workspaceId, base).catch(() => {})
  const opened = getWorkspace(base)
  // Only a log of several pages needs something to stand in for it.
  const now = opened
    .then(({ head }) => (head.seq > LOG_PAGE ? getNow(base) : null))
    .catch(() => null)
  // Most of a long log would only slow down what stands in for it, so that comes first.
  const reading = readLog(base, 0, now)
  // Whichever comes first.
  const first = Promise.race<LogItem[] | Now>([
    reading,
    now.then<LogItem[] | Now>((found) => found ?? reading),
  ])
  const [workspace, start] = await Promise.all([opened, first]).catch((error: unknown) => {
    if (isGone(error)) forget()
    throw error
  })
  const bodies = new Bodies(base, () => reader.refresh())
  const push = pushFor(base, workspace)
  const name = workspace.name ?? workspace.id
  // A stuck task opens again. A question that's a task of its own is done once it's answered, unless it
  // has steps left, which its answer leaves to an agent.
  const answer = async ({ path, seq, status, steps }: Task, author: string, body: string) => {
    const type = status === 'stuck' || steps.done < steps.total ? 'answer' : 'response'
    await append(base, { path, type, author, ref: seq, body }).catch((error: unknown) => {
      throw new Error(unansweredBecause(error), { cause: error })
    })
  }
  reader.connection('connecting')
  const opening = Array.isArray(start) ? null : new Opening(start)
  const session = {
    workspaceId: workspace.id,
    name: workspace.name,
    tier,
    host: location.host,
    log: Array.isArray(start) ? start : [],
    opening,
    bodies: bodies.cache,
    source: bodies,
    mode: 'live' as const,
    notifications: () => notificationsRow({ id: workspace.id, name }, push, () => reader.refresh()),
    answer: tier === 'r' ? undefined : answer,
    person: workspace.link.name,
    expiresAt: workspace.expiresAt,
    end: async () => (await getWorkspace(base)).expiresAt,
  }
  reader.load(session, scope)
  const head = Array.isArray(start) ? (start.at(-1)?.seq ?? 0) : start.head.seq
  let stopped = false
  if (opening) {
    void readAll(base, reading, head, () => stopped).then((log) => log && reader.complete(log))
  }
  // The reader adds each entry that arrives to the session's log.
  const latest = () => session.log.at(-1)?.seq ?? head
  let live = false
  const unfollow = follow(base, head, {
    onItem: (item) => {
      // The log can come with entries that the stream has yet to bring.
      if (item.seq > latest()) reader.append(item)
    },
    onStatus: (status) => {
      live = status === 'live'
      if (status === 'ended') forget()
      reader.connection(status)
      onStatus?.(status)
    },
  })
  const notify = notifier(
    { id: workspace.id, name },
    () => ({ tasks: reader.tasks, head: latest() }),
    push,
  )
  // Notifications are on or off for every workspace, and each one has to be told where to send them.
  void startPush(push)
  const unlisten = onSwitched(() => void startPush(push))
  const timer = window.setInterval(() => {
    reader.refresh()
    if (live) notify()
  }, REFRESH)
  return {
    name,
    stop: () => {
      stopped = true
      unfollow()
      unlisten()
      bodies.stop()
      window.clearInterval(timer)
    },
  }
}

// The whole log, as far as `head` at least. The page already shows the workspace, so a connection that
// fails is only a reason to try again, until the link has gone.
async function readAll(
  base: string,
  reading: Promise<LogItem[]>,
  head: number,
  isStopped: () => boolean,
): Promise<LogItem[] | null> {
  for (let delay = 2000; !isStopped(); delay = Math.min(delay * 2, 60_000)) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- each try follows the one before
      const log = await reading
      const last = log.at(-1)?.seq ?? 0
      // oxlint-disable-next-line no-await-in-loop
      return last < head ? [...log, ...(await readLog(base, last))] : log
    } catch (error) {
      if (isGone(error)) return null
      // oxlint-disable-next-line no-await-in-loop
      await new Promise((resolve) => window.setTimeout(resolve, delay))
      reading = readLog(base)
      reading.catch(() => {})
    }
  }
  return null
}
