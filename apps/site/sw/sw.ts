// Shows push notifications when no page can. It does nothing else: no caching and no requests.
import type { PushMessage } from '@mdplane/contract/core'
import { savedLink } from '../src/saved-links.ts'

declare const self: ServiceWorkerGlobalScope

// The open pages that show a workspace.
const pagesOf = async (id: string) =>
  (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter(({ url }) =>
    new URL(url).pathname.includes(`/${id}.`),
  )

// Safari takes push away from a site that gets a message and shows nothing, even to someone who is
// looking at the page. Other browsers let it pass.
async function mustShow(): Promise<boolean> {
  const subscription = await self.registration.pushManager.getSubscription()
  return !subscription || new URL(subscription.endpoint).host.endsWith('.push.apple.com')
}

async function show({ id, name, text, greeting }: PushMessage): Promise<void> {
  // Someone who has just turned them on is looking at the page, and at whether one comes.
  const looking = !greeting && (await pagesOf(id)).some(({ focused }) => focused)
  if (looking && !(await mustShow())) return
  // One notification for each workspace, which its latest news replaces.
  const options: NotificationOptions & { renotify: boolean } = {
    body: text,
    tag: id,
    renotify: true,
    data: id,
  }
  await self.registration.showNotification(name, options)
}

// Goes to the workspace's page if one is open, and otherwise opens the link this browser saved.
async function open(id: string): Promise<void> {
  const [page] = await pagesOf(id)
  if (page) {
    await page.focus()
    return
  }
  const link = await savedLink(id)
  if (link) await self.clients.openWindow(link)
}

// It keeps nothing that an open page relies on, so a new version takes over at once.
self.addEventListener('install', () => void self.skipWaiting())

self.addEventListener('push', (event) => {
  if (!event.data) return
  const message: PushMessage = event.data.json()
  event.waitUntil(show(message))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(open(String(event.notification.data)))
})
