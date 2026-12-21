import { expect, reader, test } from './fixtures.ts'

test('the session plays on the board and the model, and pauses when asked', async ({ page }) => {
  await page.goto('/')
  const stage = page.locator('#stage-reader')
  const { column } = reader(stage)
  const newest = page.locator('#model-log > g').last()
  // It opens with the job set and one agent started, and plays from the moment it's seen.
  await expect(newest).toContainText('Taking this.')
  await expect(column('claimed').locator('.card')).toHaveCount(2, { timeout: 10_000 })
  await expect(newest).toContainText('Reading merged PRs')
  // Below the page's header, where its buttons can be reached without scrolling again.
  await page.locator('#stage').evaluate((el) => el.scrollIntoView())
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
})

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })

  test('the session opens finished and waits to be played', async ({ page }) => {
    await page.goto('/')
    const { column } = reader(page.locator('#stage-reader'))
    await expect(column('done').locator('.card')).toHaveCount(4)
    await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible()
  })
})

test('the chain demo breaks from the entry that was changed', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Check the chain' }).click()
  await expect(page.locator('#chain-out')).toContainText('All 21 entries match their hashes.')
  await page.getByRole('button', { name: 'Change entry #15' }).click()
  await page.getByRole('button', { name: 'Check the chain' }).click()
  await expect(page.locator('#chain-out')).toContainText('broken from #15 onward')
  await expect(page.locator('.blk-status')).toHaveText([
    'Matches',
    'Matches',
    "Doesn't match",
    'After the break',
    'After the break',
  ])
})
