import type { Page } from '@playwright/test'
import {
  expect,
  expectAccessible,
  openSheet,
  reader,
  settled,
  showStatus,
  swipe,
  test,
} from './fixtures.ts'

// Skipped before the hooks run, so desktops don't load the demo for nothing.
test.skip(({ isMobile }) => !isMobile, 'phones only')

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 })
  await page.goto('/demo?session=release-2-4')
  await expect(reader(page).checked).toHaveText('22 entries checked')
})

const scrolled = (page: Page) => page.evaluate(() => Math.round(window.scrollY))
const scrollTo = (page: Page, top: number) => page.evaluate((y) => window.scrollTo(0, y), top)
const count = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Show on the board' }).getByRole('button', { name })

// Headers that folded away in some views and not in others were what made it hard to use.
test('the bar and the tabs stay where they are in every view, however far it has scrolled', async ({
  page,
}) => {
  const { card, show } = reader(page)
  const edges = () =>
    page.evaluate(() => {
      const [bar, tabs, arrow] = ['.rd-side', '.tabs', '.rd-open > svg:last-of-type'].map((part) =>
        document.querySelector(part)?.getBoundingClientRect(),
      )
      return {
        bar: [bar?.top, bar?.bottom],
        // A phone's pixels are smaller than the page's, so a page can end between two.
        tabs: Math.round(tabs?.bottom ?? 0),
        arrow: arrow?.left,
      }
    })
  const there = await edges()
  expect(there).toMatchObject({ bar: [0, 48], tabs: 480 })
  for (const view of ['Overview', 'Board', 'Messages', 'Brief'] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one view at a time
    await show(view)
    for (const top of [0, 9999]) {
      // oxlint-disable-next-line no-await-in-loop -- one place at a time
      await scrollTo(page, top)
      // oxlint-disable-next-line no-await-in-loop -- one place at a time
      expect(await edges(), `${view} at ${top}`).toEqual(there)
    }
  }
  await show('Board')
  await showStatus(page, 'done')
  await expect(card(4)).toBeVisible()
  expect(await edges()).toEqual(there)
  await card(4).click()
  const bar = page.locator('.thread-tools')
  for (const top of [0, 9999]) {
    // oxlint-disable-next-line no-await-in-loop -- one place at a time
    await scrollTo(page, top)
    // oxlint-disable-next-line no-await-in-loop -- one place at a time
    await expect.poll(async () => bar.boundingBox()).toMatchObject({ y: 0, height: 48 })
  }
})

test('the board shows a status at a time, and a swipe turns to the next', async ({
  page,
  browserName,
}) => {
  const { card, column } = reader(page)
  // It starts with what's being worked on, since nobody is asking anything.
  await expect(count(page, 'in progress')).toHaveAttribute('aria-pressed', 'true')
  await expect(card(5)).toBeVisible()
  await expect(card(4)).toBeHidden()
  await expectAccessible(page)

  await swipe(page, browserName, -200)
  await expect(count(page, 'open')).toHaveAttribute('aria-pressed', 'true')
  await swipe(page, browserName, -200)
  await expect(count(page, 'done')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.peek')).toHaveCount(0)
  await expect(card(4)).toBeVisible()
  await expect(column('claimed')).toBeHidden()
  // Nothing comes after the last.
  await swipe(page, browserName, -200)
  await expect(page.locator('.peek')).toHaveCount(0)
  await expect(count(page, 'done')).toHaveAttribute('aria-pressed', 'true')

  // Each keeps its place, and its own tab goes back to the top.
  await scrollTo(page, 150)
  await swipe(page, browserName, 200)
  await expect(count(page, 'open')).toHaveAttribute('aria-pressed', 'true')
  await swipe(page, browserName, -200)
  await expect(card(4)).toBeVisible()
  await expect.poll(() => scrolled(page)).toBe(150)
  await reader(page).show('Board')
  await expect.poll(() => scrolled(page)).toBe(0)
})

// Safari paints the page's own colour where it's pulled past an end, and the body's over that.
test('past either end of the page is more of what is at that end', async ({ page }) => {
  const { card, show } = reader(page)
  const colourOf = (part: string) =>
    page.locator(part).evaluate((element) => getComputedStyle(element).backgroundColor)
  const past = () => colourOf(':root')
  expect(await colourOf('body')).toBe('rgba(0, 0, 0, 0)')
  await show('Messages')
  await scrollTo(page, 9999)
  await expect.poll(past).toBe(await colourOf('.tabs'))
  await scrollTo(page, 0)
  await expect.poll(past).toBe(await colourOf('.rd-side'))
  await show('Board')
  await showStatus(page, 'done')
  await card(4).click()
  await expect.poll(past).toBe(await colourOf('.thread'))
})

test('a status with nothing in it says so with nothing to scroll', async ({ page }) => {
  const { column } = reader(page)
  await page.getByRole('searchbox', { name: 'Search tasks and messages' }).fill('no such thing')
  await expect(column('claimed')).toContainText('None match.')
  const spare = await page.evaluate(
    () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
  )
  expect(spare).toBe(0)
  await expectAccessible(page)
})

test('the counts line up with the cards under them', async ({ page }) => {
  await showStatus(page, 'done')
  const [first, last, card] = await Promise.all(
    [
      page.locator('.counts button').first(),
      page.locator('.counts button').last(),
      reader(page).card(4),
    ].map((part) => part.boundingBox()),
  )
  expect(first?.x).toBeCloseTo(card?.x ?? 0, 0)
  expect((last?.x ?? 0) + (last?.width ?? 0)).toBeCloseTo((card?.x ?? 0) + (card?.width ?? 0), 0)
})

test('an open task turns to the others with its status, and Back leaves them all', async ({
  page,
  browserName,
}) => {
  const { card, thread } = reader(page)
  const before = await page.evaluate(() => history.length)
  await showStatus(page, 'done')
  const tasks = await page
    .locator('[data-column="done"] .card')
    .evaluateAll((els) => els.map((el) => `#${el.dataset.task}`))
  await scrollTo(page, 120)
  await card(4).evaluate((el) => el.click())
  const at = tasks.indexOf('#4')
  await expect(thread.locator('.thread-next')).toContainText(`${at + 1} of ${tasks.length}`)

  await swipe(page, browserName, 200)
  await expect(thread.locator('.thread-path')).toContainText(tasks[at - 1] ?? 'none')
  await expect(thread.locator('.thread-next')).toContainText(`${at} of ${tasks.length}`)
  await swipe(page, browserName, -200)
  await expect(thread.locator('.thread-path')).toContainText('#4')

  // One step back, however many were read.
  expect(await page.evaluate(() => history.length)).toBe(before + 1)
  await page.goBack()
  await expect(thread).toHaveCount(0)
  await expect(card(4)).toBeVisible()
  await expect.poll(() => scrolled(page)).toBe(120)
  await page.goForward()
  await expect(thread.locator('.thread-path')).toContainText('#4')
  await page.reload()
  await expect(thread.locator('.thread-path')).toContainText('#4')
  await thread.getByRole('button', { name: 'Back to Board' }).click()
  await expect(thread).toHaveCount(0)
})

test('a sheet has the files, the agents and the status', async ({ page, browserName }) => {
  const sheet = page.getByRole('dialog', { name: 'Files and agents' })
  await openSheet(page)
  await expect(sheet).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(page.locator('.rd-open')).toBeFocused()

  await openSheet(page)
  await sheet.getByRole('button', { name: /^claude@laptop/ }).click()
  await expect(sheet).toBeHidden()
  await expect(page.locator('.card')).toHaveCount(2)

  // A finger pulls it down out of the way.
  test.skip(browserName !== 'chromium', 'only Chromium takes a real touch')
  await openSheet(page)
  await settled(page)
  const top = (await sheet.boundingBox())?.y ?? 0
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: y === undefined ? [] : [{ x: 195, y }],
    })
  await touch('touchStart', top + 16)
  for (let i = 1; i <= 10; i++) {
    // oxlint-disable-next-line no-await-in-loop -- a finger is in one place at a time
    await touch('touchMove', top + 16 + i * 20)
  }
  await touch('touchEnd')
  await expect(sheet).toBeHidden()
})
