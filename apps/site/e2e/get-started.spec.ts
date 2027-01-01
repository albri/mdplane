import { zCreateWorkspaceResponse } from '@mdplane/contract'
import { expect, expectAccessible, reader, test } from './fixtures.ts'

// Each engine names the clipboard permissions differently: WebKit lets a click write without one,
// and Firefox has neither, so the config lets Firefox read without a prompt.
const clipboard: Record<string, string[]> = {
  chromium: ['clipboard-read', 'clipboard-write'],
  webkit: ['clipboard-read'],
}
test.use({ permissions: async ({ browserName }, use) => use(clipboard[browserName] ?? []) })

// On one line, however the page wraps it, so that it pastes into a terminal as one prompt. It ends by
// having the agent ask for the job, so nobody spends tokens on one that isn't theirs.
const PROMPT = /^Read https:\/\/mdplane\.dev [^\n]+, then ask me what I want to get done\.$/

test('the dialog gives you one prompt to copy', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Get started' }).click()
  const dialog = page.getByRole('dialog', { name: 'Get started' })
  await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeFocused()
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(dialog.getByRole('status')).toHaveText('Prompt copied.')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(PROMPT)
})

test('the end of the page copies the prompt without the dialog', async ({ page }) => {
  await page.goto('/')
  const closing = page.getByRole('region', { name: 'Give your agent a task and watch the work.' })
  await closing.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(closing.getByRole('status')).toHaveText('Prompt copied.')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(PROMPT)
})

test('a prompt the browser will not copy is selected instead', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('Blocked'))
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Get started' }).click()
  const dialog = page.getByRole('dialog', { name: 'Get started' })
  await dialog.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(dialog.getByRole('status')).toContainText('The prompt is selected')
  expect(await page.evaluate(() => getSelection()?.toString())).toContain(
    'Read https://mdplane.dev',
  )
})

test('the logo stands in until the workspace arrives', async ({ page, request }) => {
  const created = await request.post('/workspaces', { data: {} })
  const { links } = zCreateWorkspaceResponse.parse(await created.json())
  const arrival = Promise.withResolvers<void>()
  await page.route(
    (url) => url.href.startsWith(links.read),
    async (route) => {
      if (!route.request().isNavigationRequest()) await arrival.promise
      await route.continue()
    },
  )
  await page.goto(links.read)
  const wait = page.getByRole('status').filter({ hasText: 'Loading…' })
  await expect(wait).toBeVisible()
  await expectAccessible(page)
  arrival.resolve()
  await expect(page.getByRole('main')).toContainText('No files yet.')
  await expect(wait).toBeHidden()
})

// The agent hands over the read link before the work starts, so people open it on nothing.
test('a read link opened early shows the work as it arrives', async ({ page, request }) => {
  const created = await request.post('/workspaces', { data: {} })
  const { links } = zCreateWorkspaceResponse.parse(await created.json())
  await page.goto(links.read)
  await expect(page.getByRole('main')).toContainText('No files yet.')
  await expectAccessible(page)

  const put = await request.put(`${links.write}/files/queue.md`, {
    headers: { 'If-None-Match': '*', 'Content-Type': 'text/markdown' },
    data: '# Agent-set job\n\nThree small tasks.\n',
  })
  expect(put.status()).toBe(201)
  await reader(page).show('Brief')
  await expect(page.getByRole('heading', { name: 'Agent-set job' })).toBeVisible()
})

// A link can put anything in a body or a message. The reader has to show it as text.
test('shows a hostile body as text', async ({ page, request }) => {
  const created = await request.post('/workspaces', { data: {} })
  const { links } = zCreateWorkspaceResponse.parse(await created.json())
  const body = [
    '# <img src=x onerror="document.title=1">',
    '<script>document.title=2</script>',
    '[click](javascript:document.title=3) [x](https://example.com/"onmouseover="document.title=4)',
  ].join('\n\n')
  const put = await request.put(`${links.write}/files/brief.md`, {
    headers: { 'If-None-Match': '*', 'Content-Type': 'text/markdown' },
    data: body,
  })
  expect(put.status()).toBe(201)

  await page.goto(links.read)
  await reader(page).show('Brief')
  const prose = page.locator('.prose')
  await expect(prose).toContainText('<script>document.title=2</script>')
  await expect(prose.locator('img, script')).toHaveCount(0)
  await expect(prose.locator('a')).toHaveCount(1)
  await expect(prose.locator('a')).toHaveAttribute(
    'href',
    'https://example.com/"onmouseover="document.title=4',
  )
  await prose.locator('a').hover()
  await expect(page).toHaveTitle(/brief\.md/)

  const comment = { path: 'brief.md', type: 'comment', author: 'codex@ci', body }
  const posted = await request.post(`${links.append}/appends`, { data: comment })
  expect(posted.status()).toBe(201)
  await reader(page).show('Messages')
  const message = page.locator('.msg-text')
  await expect(message).toContainText('<script>document.title=2</script>')
  await expect(message.locator('img, script')).toHaveCount(0)
  await expect(message.locator('a')).toHaveCount(1)
  await message.locator('a').hover()
  await expect(page).toHaveTitle(/brief\.md/)
})
