import type { Page } from '@playwright/test'
import { expect, expectAccessible, reader, settled, test } from './fixtures.ts'

// Skipped before the hooks run, so phones don't load the demo for nothing.
test.skip(({ isMobile }) => isMobile, 'wide screens only')

test.beforeEach(async ({ page }) => {
  await page.goto('/demo?session=release-2-4')
  await expect(reader(page).checked).toHaveText('22 entries checked')
})

const steps = (page: Page) => page.evaluate(() => history.length)

test('Back closes an open task, however many were read, and not the workspace', async ({
  page,
}) => {
  const { card, thread } = reader(page)
  const url = page.url()
  const before = await steps(page)
  await card(4).click()
  await expect(thread.locator('.thread-path')).toContainText('#4')
  await thread.locator('.thread-next').click()
  await expect(thread.locator('.thread-path')).not.toContainText('#4')
  await card(5).click()
  await expect(thread.locator('.thread-path')).toContainText('#5')
  expect(await steps(page)).toBe(before + 1)

  await page.goBack()
  await expect(thread).toHaveCount(0)
  expect(page.url()).toBe(url)
  await expect(card(5)).toBeFocused()
  await page.goForward()
  await expect(thread.locator('.thread-path')).toContainText('#5')
  await page.reload()
  await expect(thread.locator('.thread-path')).toContainText('#5')
  await page.goBack()
  await expect(thread).toHaveCount(0)
  await expect(card(5)).toBeVisible()
})

// The browser takes a moment to go back a step, and nobody waits for it.
test('closing a task takes its step back, and what comes straight after still counts', async ({
  page,
}) => {
  const { card, thread } = reader(page)
  const opened = () => page.evaluate(() => history.state?.task ?? null)
  const url = page.url()
  await card(4).click()
  await expect.poll(opened).toBe(4)
  await page.evaluate(() => {
    for (let i = 0; i < 2; i++) {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }
  })
  await expect(thread).toHaveCount(0)
  await expect.poll(opened).toBeNull()
  expect(page.url()).toBe(url)

  await card(4).click()
  await expect.poll(opened).toBe(4)
  // Another is opened in the same moment that this one is closed.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('[aria-label="Close thread"]')?.click()
    document.querySelector<HTMLElement>('.card[data-task="5"]')?.click()
  })
  await expect(thread.locator('.thread-path')).toContainText('#5')
  await expect.poll(opened).toBe(5)
  await page.goBack()
  await expect(thread).toHaveCount(0)
  expect(page.url()).toBe(url)
})

// The columns whose cards something lies over, and where each card is.
const board = (page: Page) =>
  page.locator('.board .card').evaluateAll((cards) => {
    const covered = new Set<string>()
    const places = cards.map((card) => {
      const { left, top, width, height } = card.getBoundingClientRect()
      for (const x of [left + 4, left + width / 2, left + width - 4]) {
        const over = document.elementFromPoint(x, top + 20)
        if (!card.contains(over)) {
          covered.add(card.closest<HTMLElement>('.col')?.dataset['column'] ?? '')
        }
      }
      return [card.dataset.task, left, top, width, height].join(' ')
    })
    return { covered: [...covered], places }
  })

test('a task opens beside what is in progress and done, and no card moves', async ({ page }) => {
  const { card, thread } = reader(page)
  for (const width of [1024, 1440, 1700]) {
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    await page.setViewportSize({ width, height: 900 })
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    const { covered, places } = await board(page)
    expect(covered, `at ${width}px`).toEqual([])
    for (const task of [4, 5]) {
      // oxlint-disable-next-line no-await-in-loop -- one task at a time
      await card(task).click()
      // oxlint-disable-next-line no-await-in-loop -- one task at a time
      await expect(thread.locator('.thread-path')).toContainText(`#${task}`)
      // oxlint-disable-next-line no-await-in-loop -- one task at a time
      await settled(page)
      // oxlint-disable-next-line no-await-in-loop -- one task at a time
      expect(await board(page), `#${task} at ${width}px`).toEqual({ covered: [], places })
    }
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    await page.keyboard.press('Escape')
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    await expect(thread).toHaveCount(0)
  }
  // Wide enough for all of it.
  await page.setViewportSize({ width: 1920, height: 900 })
  await card(4).click()
  await settled(page)
  expect((await board(page)).covered).toEqual([])
})

test('what an open task lies over is out of reach until it closes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { card, column, standing, thread } = reader(page)
  const files = page.getByRole('navigation', { name: 'Files and agents' })
  await card(3).click()
  await expect(thread).toBeFocused()
  await expect(files).toBeHidden()
  await expect(column('open')).toBeHidden()
  // Whether it's live and checked is still there to see.
  await expect(standing).toBeInViewport({ ratio: 1 })
  await expectAccessible(page)
  await thread.getByRole('button', { name: 'Close thread' }).click()
  await expect(files).toBeVisible()
  await expect(card(3)).toBeFocused()
})
