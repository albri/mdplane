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

test('only one agent at a time gets a task, and loses it by going quiet', async ({ page }) => {
  await page.goto('/')
  const agents = page.locator('#claims .figure .is-agent')
  const said = page.locator('#claims-out')
  const send = page.getByRole('button', { name: 'Send an agent' })
  await page.locator('#claims .figure').scrollIntoViewIfNeeded()
  await expect(said).toHaveText('codex@ci got to #2 first, so opencode@vps claims #4.')
  // Nobody asked for it, so it isn't read out.
  await expect(said).toHaveAttribute('aria-live', 'off')

  // Pressed twice at once, they still go one after the other.
  await send.click()
  await send.click()
  await expect(said).toHaveText('All three are taken, so claude@laptop waits.', { timeout: 15_000 })
  await expect(agents).toHaveCount(4)
  const places = await agents
    .locator('.eye')
    .evaluateAll((eyes) => eyes.map((eye) => eye.getAttribute('d')))
  expect(new Set(places).size).toBe(4)

  await page.getByRole('button', { name: 'Have one go quiet' }).click()
  await expect(said).toHaveText('gemini@desktop went quiet, so claude@laptop claims #5.', {
    timeout: 15_000,
  })
  await expect(agents).toHaveCount(3)
})

test('agents take their tasks at once for people who prefer less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const said = page.locator('#claims-out')
  await expect(said).toHaveText('codex@ci got to #2 first, so opencode@vps claims #4.')
  await page.getByRole('button', { name: 'Send an agent' }).click()
  await expect(said).toContainText('gemini@desktop claims #5', { timeout: 500 })
})

test('changing an old entry brings down every one after it', async ({ page }) => {
  await page.goto('/')
  const tower = page.locator('#chain')
  const wrong = tower.locator('.is-wrong')
  const said = page.locator('#chain-out')
  await expect(tower.locator('.block')).toHaveCount(9)
  await page.getByRole('button', { name: 'Check the chain' }).click()
  await expect(said).toContainText('All 21 entries match their hashes.')
  await page.getByRole('button', { name: 'Change entry #15' }).click()
  await expect(said).toContainText('broken from #15 onward')
  await expect(wrong).toHaveCount(7)
  await expect(tower.locator('.block:not(.is-wrong)')).toContainText(['#13', '#14'])

  await page.getByRole('button', { name: 'Undo the change' }).click()
  await expect(wrong).toHaveCount(0)
  await page.getByRole('button', { name: 'Check the chain' }).click()
  await expect(said).toContainText('All 21 entries match their hashes.')
})

test('the tower falls by itself once, and only for people who take animation', async ({ page }) => {
  await page.goto('/')
  const wrong = page.locator('#chain .is-wrong')
  await page.locator('#chain').scrollIntoViewIfNeeded()
  await expect(wrong).toHaveCount(7)
  // Nobody asked for it, so it isn't read out.
  await expect(page.locator('#chain-out')).toHaveAttribute('aria-live', 'off')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.reload()
  await page.locator('#chain').scrollIntoViewIfNeeded()
  await page.waitForTimeout(1500)
  await expect(wrong).toHaveCount(0)
})

// The labels used to wait until all of a drawing was in view, so a page that stopped short of that
// showed blank boxes.
test('a drawing says what its parts are by the time most of it can be seen', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#chain .block')).toHaveCount(9)
  const drawings = page.locator('main :is(.figure, .architecture)')
  for (const drawing of await drawings.all()) {
    // oxlint-disable-next-line no-await-in-loop -- the page can only be in one place at a time
    const faint = await drawing.evaluate(async (svg) => {
      const { bottom, height } = svg.getBoundingClientRect()
      window.scrollBy({ top: bottom - height * 0.3 - window.innerHeight, behavior: 'instant' })
      await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
      return [...svg.querySelectorAll('text, .block')]
        .filter((part) => Number(getComputedStyle(part).opacity) < 1)
        .map((part) => part.textContent)
    })
    expect(faint).toEqual([])
  }
})
