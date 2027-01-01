import type { Page } from '@playwright/test'
import { expect, expectAccessible, reader, showStatus, test } from './fixtures.ts'

test.use({ opensOn: 'overview' })

const KINDS = ['asks', 'claimed', 'open', 'done'] as const

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/demo?session=release-2-4')
  await expect(reader(page).checked).toHaveText(/22 entries checked/)
})

// The tasks as a keyboard and a screen reader find them.
const listed = (page: Page) => page.getByRole('list', { name: 'Tasks' }).getByRole('button')
const counts = (page: Page) => page.getByRole('group', { name: 'Show only' }).getByRole('button')

test('shows every task, and how many there are of each kind', async ({ page, isMobile }) => {
  await expect(page.getByRole('button', { name: 'Overview' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(counts(page)).toHaveText([
    isMobile ? /0\s*needs answer/ : /0\s*need an answer/,
    /1\s*in progress/,
    /0\s*open/,
    /3\s*done/,
  ])
  // The cancelled task is only on the board.
  await expect(listed(page)).toHaveCount(4)
  await expect(listed(page).filter({ hasText: 'Update the API reference' })).toContainText(
    'In progress',
  )
  // Something is drawn, in more than the colour of the ground.
  const colours = await page.locator('.overview canvas').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
    return new Set(new Uint32Array(data.buffer)).size
  })
  expect(colours).toBeGreaterThan(50)
  await expectAccessible(page)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expectAccessible(page)
})

test('the keyboard goes through the tasks and opens one', async ({ page }) => {
  const { thread } = reader(page)
  const task = listed(page).filter({ hasText: 'Update the API reference' })
  await task.focus()
  await expect(page.locator('.ov-tip')).toHaveText(/Update the API reference/)
  await page.keyboard.press('Enter')
  await expect(thread).toBeFocused()
  await expect(thread.getByRole('heading')).toHaveText(/Update the API reference/)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(thread).toHaveCount(0)
  await expect(task).toBeFocused()
})

test('the drawing has its colours', async ({ page }) => {
  // Most of it is ground, so on average it's as blue as the ground is.
  const average = () =>
    page.locator('.overview canvas').evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
      const sums = [0, 0, 0]
      for (let i = 0; i < data.length; i += 4) {
        for (const channel of [0, 1, 2]) sums[channel] += data[i + channel]
      }
      return sums.map((sum) => (sum * 4) / data.length)
    })
  await expect.poll(async () => (await average())[2]).toBeGreaterThan(200)
  expect((await average())[0]).toBeLessThan(100)
})

test('pressing a task in the drawing opens it', async ({ page, isMobile }) => {
  const { thread } = reader(page)
  // Its name comes up just over it, which says where it's drawn.
  const task = listed(page).filter({ hasText: 'Update the API reference' })
  await task.focus()
  const tip = page.locator('.ov-tip')
  await expect(tip).toBeVisible()
  const box = await tip.boundingBox()
  if (!box) throw new Error('The task has no name')
  await task.blur()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + (isMobile ? 24 : 30))
  await expect(thread.getByRole('heading')).toHaveText(/Update the API reference/)
})

test('a count shows only its tasks, until it is pressed again', async ({ page }) => {
  const picture = () =>
    page.locator('.overview canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const done = counts(page).filter({ hasText: 'done' })
  const before = await picture()
  await done.click()
  await expect(done).toHaveAttribute('aria-pressed', 'true')
  await expect(listed(page)).toHaveCount(3)
  await expect.poll(picture).not.toBe(before)
  // The others still say how many there are, and lead straight to them.
  await expect(counts(page).filter({ hasText: 'in progress' })).toHaveText(/1\s*in progress/)
  await expectAccessible(page)
  await counts(page).filter({ hasText: 'in progress' }).click()
  await expect(done).toHaveAttribute('aria-pressed', 'false')
  await expect(listed(page)).toHaveText([/Update the API reference/])
  await counts(page).filter({ hasText: 'in progress' }).click()
  await expect(listed(page)).toHaveCount(4)
})

test('the counts stand where the board has them', async ({ page }) => {
  const { show } = reader(page)
  const marksIn = (group: string) =>
    page
      .getByRole('group', { name: group })
      .locator('i')
      .evaluateAll((marks) =>
        marks.map((mark) => {
          const { left, width, height } = mark.getBoundingClientRect()
          return [left, width, height].map(Math.round)
        }),
      )
  // A phone, and a small tablet that's laid out as one.
  for (const width of [390, 744]) {
    /* oxlint-disable no-await-in-loop -- one width after another */
    await page.setViewportSize({ width, height: 800 })
    await show('Board')
    await expect(page.getByRole('group', { name: 'Show on the board' })).toBeVisible()
    const board = await marksIn('Show on the board')
    expect(board.map(([, ...size]) => size.join(' x '))).toEqual(KINDS.map(() => '11 x 11'))
    await show('Overview')
    await expect(counts(page).first()).toBeVisible()
    expect(await marksIn('Show only')).toEqual(board)
    /* oxlint-enable no-await-in-loop */
  }
  // Anything wider has columns there, and the first count starts where the first of those does.
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('.rd-side .lists')).toBeVisible()
  const [[left] = []] = await marksIn('Show only')
  await show('Board')
  const heading = await page.locator('[data-column="open"] .col-head > :first-child').boundingBox()
  expect(Math.round(heading?.x ?? 0)).toBe(left)
})

test('each task in a column leads to the next', async ({ page }) => {
  const { column, show, thread } = reader(page)
  await show('Board')
  await showStatus(page, 'done')
  const cards = column('done').locator('.card')
  await cards.first().focus()

  // All of them can be read without going back in between.
  const tasks = await cards.evaluateAll((els) => els.map((el) => `#${el.dataset.task}`))
  await page.keyboard.press('Enter')
  for (const [i, task] of tasks.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await expect(thread.locator('.thread-path')).toContainText(task)
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await expect(thread.locator('.thread-next')).toContainText(`${i + 1} of ${tasks.length}`)
    // oxlint-disable-next-line no-await-in-loop -- one after another
    await thread.getByRole('button', { name: /next task$/ }).click()
  }
  await expect(thread.locator('.thread-path')).toContainText(tasks[0] ?? '')
  await expect(thread).toBeFocused()
})

test('the drawing turns, and the view is kept for next time', async ({ page }) => {
  const picture = () =>
    page.locator('.overview canvas').evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
  const before = await picture()
  await page.getByRole('button', { name: 'Turn left' }).click()
  await expect.poll(picture).not.toBe(before)

  await reader(page).show('Board')
  await page.reload()
  await showStatus(page, 'done')
  await expect(reader(page).column('done')).toBeVisible()
})
