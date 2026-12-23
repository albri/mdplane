import type { Page } from '@playwright/test'
import { expect, expectAccessible, reader, test } from './fixtures.ts'

const stageOf = (page: Page) => page.locator('#stage-reader')
// How many entries the reader has checked.
const entries = async (page: Page) =>
  Number.parseInt((await reader(stageOf(page)).checked.textContent()) ?? '', 10) || 0

// Whether the page has come to rest at the reader, which stops right under the site's header. A press
// in its last pixel of scrolling leaves it where the press had to scroll to.
const arrived = (page: Page) =>
  page.locator('#stage').evaluate(async (el) => {
    const away = () =>
      el.getBoundingClientRect().top - Number.parseFloat(getComputedStyle(el).scrollMarginTop)
    const before = away()
    await new Promise((done) => {
      setTimeout(done, 150)
    })
    return away() === before && Math.abs(before) < 1
  })

test('the session plays from the moment it is seen, and pauses when asked', async ({ page }) => {
  await page.goto('/')
  const { column } = reader(stageOf(page))
  await expect(column('claimed').locator('.card').first()).toBeVisible()
  await expect(column('done').locator('.card').first()).toBeVisible({ timeout: 15_000 })
  await page.locator('#stage').evaluate((el) => el.scrollIntoView())
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  // An entry that was on its way still arrives.
  await page.waitForTimeout(500)
  const paused = await entries(page)
  await page.waitForTimeout(2500)
  expect(await entries(page)).toBe(paused)
})

test("each view's name under the reader shows that view in it", async ({ page }) => {
  await page.goto('/')
  const stage = stageOf(page)
  const views = page.locator('#stage-views')
  for (const [name, shown] of [
    ['Overview', stage.locator('.overview canvas')],
    ['Messages', reader(stage).messages],
    ['Brief', stage.getByText('Pay with a gift card at the checkout')],
    ['Board', reader(stage).column('claimed')],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one view at a time
    await views.getByRole('button', { name }).click()
    // oxlint-disable-next-line no-await-in-loop -- one view at a time
    await expect(shown).toBeVisible()
    // The page scrolls to the reader, and has to be there before the next press moves it again.
    // oxlint-disable-next-line no-await-in-loop -- one view at a time
    await expect.poll(() => arrived(page)).toBe(true)
  }
})

test.describe('with less motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })

  test('a visitor sees what needs an answer, gives one and the agents carry on', async ({
    page,
  }) => {
    await page.goto('/')
    const { column, thread } = reader(stageOf(page))
    // Everything that can be done without an answer has been.
    await expect(column('asks').locator('.card')).toHaveCount(3)
    await expect(column('claimed').locator('.card')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible()
    await expectAccessible(page)

    // The name over a task in the picture leads to its thread in the reader.
    await page.locator('#hero-picture').getByText('Jodie').click()
    await expect(stageOf(page)).toBeInViewport({ ratio: 0.5 })
    await expect(thread.getByRole('heading')).toHaveText('Release the checkout')
    const before = await entries(page)
    await thread.getByRole('button', { name: 'Yes' }).click()
    await expect(thread.locator('.thread-head')).toContainText('Done, finished by')
    await expect(thread).toContainText('Jodie said: Yes.')
    expect(await entries(page)).toBeGreaterThan(before + 3)
    await expect(column('asks').locator('.card')).toHaveCount(2)
  })
})

test('the chain demo breaks from the entry that was changed', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#chain .blk')).toHaveCount(5)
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
