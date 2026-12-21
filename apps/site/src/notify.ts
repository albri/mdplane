// Notifications for whoever leaves a live workspace open behind other windows. The page makes them
// itself: nothing about the workspace goes through a push service, and they stop when it's closed.
import { lapsed, type Task, titleOf } from './model.ts'

const KEY = 'mdplane-notify'

export type Notifications = 'on' | 'off' | 'blocked'

// Whether they're on, or null where a page can't make them. Phones are left out: they suspend a
// page that isn't in front, so it would say nothing until it was.
export function notifications(): Notifications | null {
  if (!('Notification' in window) || window.matchMedia('(pointer: coarse)').matches) return null
  if (Notification.permission === 'denied') return 'blocked'
  try {
    const on = Notification.permission === 'granted' && localStorage.getItem(KEY) === 'on'
    return on ? 'on' : 'off'
  } catch {
    // Storage can be unavailable, and then there's nowhere to keep the choice.
    return null
  }
}

// Turns them on or off for every workspace opened in this browser. The browser asks first.
export async function switchNotifications(): Promise<void> {
  const on = notifications() === 'off' && (await Notification.requestPermission()) === 'granted'
  localStorage.setItem(KEY, on ? 'on' : 'off')
}

const waiting = ({ status }: Task) => status === 'open' || status === 'claimed'

// What is worth coming back for, given the tasks as they were and as they are, with the entry that
// brought it about.
export function news(was: Task[], now: Task[]): { seq: number; text: string } | null {
  const pending = new Set(was.filter(waiting).map(({ seq }) => seq))
  // Deleting a file takes its tasks away without finishing them, so one that was waiting has to be
  // among those that closed.
  if (!now.some(waiting) && now.some(({ seq }) => pending.has(seq))) {
    const last = now.reduce((a, b) => (b.turn.seq > a.turn.seq ? b : a))
    const what = now.length === 1 ? 'The task' : `The last of ${now.length} tasks`
    return {
      seq: last.turn.seq,
      text: `${what} ${last.status === 'cancelled' ? 'was cancelled' : 'is done'}.`,
    }
  }
  const held = new Set(was.filter(({ status }) => status === 'claimed').map(({ seq }) => seq))
  const [task, ...more] = now.filter((t) => held.has(t.seq) && lapsed(t))
  if (!task) return null
  const { seq, author } = task.turn
  return {
    seq,
    text:
      more.length > 0
        ? `${more.length + 1} claims ran out, so their tasks are open again.`
        : `${author}'s claim ran out, so this task is open again: ${titleOf(task.body)}`,
  }
}

// Compares a workspace's tasks with the last time it was called, and says what happened if nobody
// is looking. A page that has missed a renewal, as after its computer sleeps, would take a claim for
// one that ran out, so `current` first asks whether the page has the whole log. If it doesn't, the
// next call compares again.
export function notifier(
  workspace: { id: string; name: string },
  tasks: () => Task[],
  current: () => Promise<boolean>,
): () => Promise<void> {
  let was = tasks()
  let asking = false
  return async () => {
    if (asking) return
    const now = tasks()
    const found = news(was, now)
    if (found && !document.hasFocus() && notifications() === 'on') {
      asking = true
      const sure = await current().catch(() => false)
      asking = false
      if (!sure) return
      show(workspace, found)
    }
    was = now
  }
}

function show(workspace: { id: string; name: string }, found: { seq: number; text: string }): void {
  // The tag keeps two tabs on one workspace from saying the same thing twice.
  const notification = new Notification(workspace.name, {
    body: found.text,
    tag: `${workspace.id}/${found.seq}`,
  })
  notification.addEventListener('click', () => {
    window.focus()
    notification.close()
  })
}
