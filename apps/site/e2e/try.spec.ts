import { zCreateWorkspaceResponse } from '@mdplane/contract'
import { expect, expectAccessible, reader, test } from './fixtures.ts'

// Each engine names the clipboard permissions differently: WebKit lets a click write without one,
// and Firefox has neither, so the config lets Firefox read without a prompt.
const clipboard: Record<string, string[]> = {
  chromium: ['clipboard-read', 'clipboard-write'],
  webkit: ['clipboard-read'],
}
test.use({ permissions: async ({ browserName }, use) => use(clipboard[browserName] ?? []) })

test('a scripted agent sets a job and works through it, live', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try it with your agent' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Try it with your agent' })
  await expect(dialog.getByRole('button', { name: 'Create workspace' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Create workspace' }).click()
  await expect(dialog.getByRole('button', { name: 'Copy prompt' })).toBeFocused()
  // The buttons copy the links; the page never shows a key.
  await expect(dialog).toContainText('••••')
  await expect(dialog).not.toContainText(/\/[raw]\/[\w-]+\.[\w-]{8,}/)
  await expectAccessible(page)

  // Copying all three keeps them together, labelled, so the prompt can't push one off the clipboard.
  await dialog.getByRole('button', { name: 'Copy all links' }).click()
  await expect(dialog.getByRole('status')).toHaveText('All links copied.')
  const saved = await page.evaluate(() => navigator.clipboard.readText())
  for (const [name, tier] of [
    ['Read', 'r'],
    ['Append', 'a'],
    ['Write', 'w'],
  ]) {
    expect(saved).toMatch(new RegExp(`^${name}: http://\\S+/${tier}/wk_\\w+\\.\\S+$`, 'm'))
  }

  await dialog.getByRole('button', { name: 'Run a scripted agent' }).click()
  await expect(dialog).toBeHidden()
  const { checked, column, said, status } = reader(page.locator('#stage-reader'))
  await expect(status).toHaveText('Live')
  await expect(column('done').locator('.card')).toHaveCount(1, { timeout: 20_000 })
  await expect(checked).toHaveText(/ checked$/)
  await expect(said).toHaveText('scripted-agent@browser finished task #2.')

  // The links stay a click away for as long as the page is open.
  await page.getByRole('button', { name: 'Your links' }).click()
  await expect(dialog.getByRole('button', { name: 'Copy all links' })).toBeFocused()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()

  await page.getByRole('link', { name: 'Open it full screen' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('welcome')
  await expect(page).toHaveTitle('welcome.md · welcome · mdplane')
  await reader(page).standing.click()
  await expect(page.locator('.details')).toContainText('••••')
  await expect(page.locator('.details')).not.toContainText(/\/[raw]\/[\w-]+\.[\w-]{8,}/)
  await expectAccessible(page)
})

test.describe('when the page cannot connect', () => {
  const log = /\/log\?/
  test.use({ failing: [log] })

  test('the scripted agent waits until it can', async ({ page }) => {
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PUT') writes.push(request.method())
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Try it with your agent' }).first().click()
    const dialog = page.getByRole('dialog', { name: 'Try it with your agent' })
    await dialog.getByRole('button', { name: 'Create workspace' }).click()
    await page.route(log, (route) => route.abort())
    await dialog.getByRole('button', { name: 'Run a scripted agent' }).click()
    await expect(page.locator('#stage-text')).toHaveText(/^Couldn't connect to your workspace\./)
    // Longer than the agent pauses before its first request.
    await page.waitForTimeout(2500)
    expect(writes).toEqual([])

    await page.unroute(log)
    await page.getByRole('button', { name: 'Your links' }).click()
    await dialog.getByRole('button', { name: 'Run a scripted agent' }).click()
    const { column } = reader(page.locator('#stage-reader'))
    await expect(column('done').locator('.card')).toHaveCount(1, { timeout: 20_000 })
  })
})

test('the prompt hands your agent the job, and the page waits for its brief', async ({
  page,
  request,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Try it with your agent' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Try it with your agent' })
  await dialog.getByRole('button', { name: 'Create workspace' }).click()
  await dialog.getByRole('button', { name: 'Copy prompt' }).click()
  await expect(dialog.getByRole('status')).toHaveText('Prompt copied.')
  const prompt = await page.evaluate(() => navigator.clipboard.readText())
  // The agent leads, so it gets the write link.
  const write = /^Read (http:\/\/\S+\/w\/wk_\w+\.\w+) and follow the instructions\. Lead /.exec(
    prompt,
  )?.[1]
  expect(write).toBeDefined()

  await dialog.getByRole('button', { name: 'Watch here' }).click()
  const stage = page.locator('#stage-reader')
  await expect(page.locator('#stage-text')).toHaveText(
    "Your agent's work appears here as it happens.",
  )
  await expect(stage).toContainText('No files yet.')
  await expectAccessible(page)

  const put = await request.put(`${write}/files/queue.md`, {
    headers: { 'If-None-Match': '*', 'Content-Type': 'text/markdown' },
    data: '# Agent-set job\n\nThree small tasks.\n',
  })
  expect(put.status()).toBe(201)
  await reader(stage).show('Brief')
  await expect(stage.getByRole('heading', { name: 'Agent-set job' })).toBeVisible()

  // The sample is a click away again, finished.
  await page.getByRole('button', { name: 'Back to the sample' }).click()
  await expect(stage).toContainText('release-2-4')
  await expect(page.getByRole('button', { name: 'Play again' })).toBeFocused()
})

// A write link can put anything in a body. The reader has to show it as text.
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
})
