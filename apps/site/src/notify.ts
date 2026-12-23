// Notifications for whoever has turned away from a live workspace. They come by push where the
// browser and the server have it, so they reach someone who has closed the page. Elsewhere the page
// makes them itself, for as long as it's open.
import { GREETING, news } from '@mdplane/contract/core'
import type { Task } from './model.ts'
import type { Push } from './push.ts'
import { forgetLinks } from './saved-links.ts'

const KEY = 'mdplane-notify'

export type Notifications = 'on' | 'off' | 'blocked'

// Phones suspend a page that isn't in front, so one would say nothing until it was.
const canPageNotify = () => !window.matchMedia('(pointer: coarse)').matches

// Whether they're on, or null where there's no way to make them.
export function notifications(push?: Push | null): Notifications | null {
  if (!('Notification' in window) || !(push || canPageNotify())) return null
  if (Notification.permission === 'denied') return 'blocked'
  try {
    const on = Notification.permission === 'granted' && localStorage.getItem(KEY) === 'on'
    return on ? 'on' : 'off'
  } catch {
    // Storage can be unavailable, and then there's nowhere to keep the choice.
    return null
  }
}

// Turns them on or off for every workspace opened in this browser. The browser asks first. Turning
// them on shows one at once, by the way that later ones will come, so it's clear whether they work.
// `changed` runs at each step, since starting push can take a while.
export async function switchNotifications(
  workspace: { id: string; name: string },
  push: Push | null | undefined,
  changed: () => void,
): Promise<void> {
  const on = notifications(push) === 'off' && (await Notification.requestPermission()) === 'granted'
  localStorage.setItem(KEY, on ? 'on' : 'off')
  if (!on) {
    changed()
    return endPush()
  }
  const starting = startPush(push, true)
  changed()
  await starting
  if (push?.state !== 'on' && canPageNotify() && notifications(push) === 'on') {
    show(workspace, GREETING, 'on')
  }
  changed()
}

// Has a workspace's news sent by push, if notifications are on. A browser's first subscription can
// take half a minute. Until then the page makes them, and someone can turn them off again.
export async function startPush(push?: Push | null, greet = false): Promise<void> {
  if (!push || notifications(push) !== 'on') return
  const able = await push.start(greet)
  // A phone whose browser refused push has nothing else to turn on.
  if (!able && !canPageNotify()) localStorage.setItem(KEY, 'off')
  if (notifications(push) !== 'on') await endPush()
}

// Ends them for every workspace. Each one drops the subscription the next time it has news.
async function endPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  await forgetLinks()
  const registration = await navigator.serviceWorker.getRegistration('/')
  await (await registration?.pushManager?.getSubscription())?.unsubscribe()
}

// Calls back when another tab turns them on or off. Returns a way to stop.
export function onSwitched(change: () => void): () => void {
  const listen = (event: StorageEvent) => {
    if (event.key === KEY) change()
  }
  window.addEventListener('storage', listen)
  return () => window.removeEventListener('storage', listen)
}

// Compares a workspace's tasks with the last time it was called, and says what happened if nobody
// is looking. A page that has missed a renewal, as after its computer sleeps, would take a claim for
// one that ran out, so `current` first asks whether the page has the whole log. If it doesn't, the
// next call compares again.
export function notifier(
  workspace: { id: string; name: string },
  look: () => { tasks: Task[]; head: number },
  current: () => Promise<boolean>,
  push: Push | null,
): () => Promise<void> {
  let was = look()
  let asking = false
  return async () => {
    if (asking) return
    const now = look()
    const found = news(was.tasks, now.tasks, was.head)
    const needed = push?.state !== 'on' && canPageNotify() && notifications() === 'on'
    if (found && needed && !document.hasFocus()) {
      asking = true
      const sure = await current().catch(() => false)
      asking = false
      if (!sure) return
      show(workspace, found.text, found.seq)
    }
    was = now
  }
}

function show(workspace: { id: string; name: string }, text: string, about: number | 'on'): void {
  // The tag keeps two tabs on one workspace from saying the same thing twice.
  const notification = new Notification(workspace.name, {
    body: text,
    tag: `${workspace.id}/${about}`,
  })
  notification.addEventListener('click', () => {
    window.focus()
    notification.close()
  })
}
