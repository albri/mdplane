// Watches a live workspace for news to notify about. Apart from the switch for notifications, which
// comes with the reader, so that only a page with a live workspace loads it.
import { news } from '@mdplane/contract/core'
import type { Task } from './model.ts'
import { canPageNotify, notifications, show } from './notify.ts'
import type { Push } from './push.ts'

// Says what has happened to a workspace's tasks since the last time it was called, if nobody is
// looking.
export function notifier(
  workspace: { id: string; name: string },
  look: () => { tasks: Task[]; head: number },
  push: Push | null,
): () => void {
  let { head: seen } = look()
  return () => {
    const { tasks, head } = look()
    const found = news(tasks, seen)
    seen = head
    const needed = push?.state !== 'on' && canPageNotify() && notifications() === 'on'
    if (found && needed && !document.hasFocus()) show(workspace, found.text, found.seq)
  }
}
