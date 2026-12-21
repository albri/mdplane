// Keeps a reader in step with a real workspace: loads its log, then hands on each new entry from
// the live stream in order. Bodies load when the reader asks for them.
import { Bodies, follow, getWorkspace, type LinkInfo, readLog } from './api.ts'
import type { LiveStatus } from './model.ts'
import { notifier } from './notify.ts'
import type { Reader } from './reader/reader.ts'

// How often a live reader redraws with nothing new to show, for the ages on its cards, and looks for
// news. An agent that finishes a task often adds the next one, and by then it usually has.
const REFRESH = 15_000

type Options = {
  scope?: string
  onStatus?: (status: LiveStatus) => void
}

// Resolves once the reader shows the workspace, with a way to stop following it.
export async function watch(
  { base, tier }: LinkInfo,
  reader: Reader,
  { scope, onStatus }: Options = {},
): Promise<{ name: string; stop: () => void }> {
  const [workspace, log] = await Promise.all([getWorkspace(base), readLog(base)])
  const bodies = new Bodies(base, () => reader.refresh())
  reader.connection('connecting')
  reader.load(
    {
      workspaceId: workspace.id,
      name: workspace.name,
      tier,
      host: location.host,
      log,
      bodies: bodies.cache,
      source: bodies,
      mode: 'live',
      expiresAt: workspace.expiresAt,
    },
    scope,
  )
  let live = false
  const unfollow = follow(base, log.at(-1)?.seq ?? 0, {
    onItem: (item) => reader.append(item),
    onStatus: (status) => {
      live = status === 'live'
      reader.connection(status)
      onStatus?.(status)
    },
  })
  const name = workspace.name ?? workspace.id
  const notify = notifier(
    { id: workspace.id, name },
    () => reader.tasks,
    // The reader adds each entry that arrives to `log`.
    async () => (await getWorkspace(base)).head.seq === (log.at(-1)?.seq ?? 0),
  )
  const timer = window.setInterval(() => {
    reader.refresh()
    if (live) void notify()
  }, REFRESH)
  return {
    name,
    stop: () => {
      unfollow()
      bodies.stop()
      window.clearInterval(timer)
    },
  }
}
