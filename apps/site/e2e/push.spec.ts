import { zCreateWorkspaceResponse } from '@mdplane/contract'
import { expect, openSheet, reader, test } from './fixtures.ts'

// Only Chromium lets a test deliver a push, and the smaller build that tests use blocks
// notifications.
test.use({ channel: 'chromium' })
test.skip(({ browserName }) => browserName !== 'chromium', 'no way to deliver a push')

// A test has no push service to subscribe with, so the subscription is made up. The first message goes
// out as soon as someone turns them on, so the server's part is made up too.
test('push notifications arrive with the workspace closed', async ({ page, context, request }) => {
  await context.grantPermissions(['notifications'])
  await page.addInitScript(() => {
    let subscription: PushSubscription | null = null
    PushManager.prototype.getSubscription = async () => subscription
    PushManager.prototype.subscribe = async () => {
      const made = {
        endpoint: 'https://fcm.googleapis.com/fcm/send/made-up-by-a-test',
        keys: {
          p256dh:
            'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
          auth: 'BTBZMqHH6r4Tts7J_aSIgg',
        },
      }
      const unsubscribe = async () => {
        subscription = null
        document.documentElement.dataset.unsubscribed = ''
        return true
      }
      // Slow, as a browser's first one is.
      await new Promise((resolve) => setTimeout(resolve, 500))
      const own: PushSubscription = Object.create(PushSubscription.prototype)
      subscription = Object.assign(own, { toJSON: () => made, unsubscribe })
      return subscription
    }
  })
  const devtools = await context.newCDPSession(page)
  const registered = new Promise<string>((resolve) => {
    devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const [registration] = registrations
      if (registration) resolve(registration.registrationId)
    })
  })
  await devtools.send('ServiceWorker.enable')

  const created = await request.post('/workspaces', { data: {} })
  const { id, links } = zCreateWorkspaceResponse.parse(await created.json())
  await page.goto(links.read)
  await expect(reader(page).status).toHaveText('Live')
  await openSheet(page)
  await reader(page).standing.click()
  const details = page.locator('.details')
  await expect(details).toContainText('even with this page closed')
  const greeted: unknown[] = []
  await page.route(`${links.read}/push`, async (route) => {
    greeted.push(route.request().postDataJSON().greet)
    await route.fulfill({ status: 204 })
  })
  const subscribed = page.waitForResponse(`${links.read}/push`)
  await details.getByRole('button', { name: 'Turn on' }).click()
  await expect(details).toContainText('Turning on')
  await subscribed
  await expect(details).toContainText('One comes when you turn them on')

  // Turned off before the browser has finished subscribing, it doesn't stay subscribed.
  await details.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-unsubscribed')
  await details.getByRole('button', { name: 'Turn on' }).click()
  await page.evaluate(() => delete document.documentElement.dataset.unsubscribed)
  await details.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-unsubscribed')
  // The browser keeps the link of a workspace only while it can send notifications.
  const saved = () => page.evaluate(() => caches.has('mdplane-links'))
  await expect.poll(saved).toBe(false)
  await details.getByRole('button', { name: 'Turn on' }).click()
  await expect.poll(saved).toBe(true)

  // Only turning them on asks for a first message, not each visit.
  greeted.length = 0
  await page.reload()
  await expect.poll(() => greeted).toEqual([false])

  await page.goto('/privacy')
  // The scripts below are strings because the test's types are a page's, not a service worker's.
  // What it shows is caught on the way, since Chromium can lose a notification from its list when
  // the list is read too soon.
  const [worker] = context.serviceWorkers()
  if (!worker) throw new Error('No service worker')
  await worker.evaluate(`
    self.shown = new Promise((resolve) => {
      registration.showNotification = async (title, options) => resolve({ title, ...options })
    })
    self.opened = new Promise((resolve) => {
      clients.openWindow = async (url) => resolve(url)
    })
    null
  `)
  await devtools.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(links.read).origin,
    registrationId: await registered,
    data: JSON.stringify({ id, name: 'release', text: 'The task is done.' }),
  })
  expect(await worker.evaluate('shown')).toMatchObject({
    title: 'release',
    body: 'The task is done.',
  })

  // A test can't click a notification, and a browser opens a window only for a real click.
  await worker.evaluate(`
    shown.then(({ data }) => {
      const notification = { data, close() {} }
      dispatchEvent(Object.assign(new ExtendableEvent('notificationclick'), { notification }))
    })
  `)
  expect(await worker.evaluate('opened')).toBe(links.read)

  // Someone who is looking at the workspace sees its news there. The first message is different:
  // they have just asked for it. A test can't choose which window has the focus, so it says so.
  const shownTo = (message: object) =>
    worker.evaluate(`(async () => {
      const shown = []
      registration.showNotification = async (title, { body }) => shown.push(body)
      registration.pushManager.getSubscription = async () => ({ endpoint: 'https://fcm.googleapis.com/x' })
      clients.matchAll = async () => [{ url: ${JSON.stringify(links.read)}, focused: true }]
      const handled = []
      const data = { json: () => (${JSON.stringify({ id, name: 'release', ...message })}) }
      const waitUntil = (work) => handled.push(work)
      dispatchEvent(Object.assign(new ExtendableEvent('push'), { data, waitUntil }))
      await Promise.all(handled)
      return shown
    })()`)
  expect(await shownTo({ text: 'The task is done.' })).toEqual([])
  expect(await shownTo({ text: 'Notifications are on.', greeting: true })).toEqual([
    'Notifications are on.',
  ])
})
