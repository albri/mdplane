import { expect, expectAccessible, reader, sideways, test } from './fixtures.ts'

test.beforeEach(async ({ page }) => {
  await page.goto('/demo?session=release-2-4')
  await expect(reader(page).checked).toHaveText('22 entries checked')
})

test('shows every task in the column for where it is', async ({ page }) => {
  const { column, card } = reader(page)
  await expect(column('open').locator('.card')).toHaveCount(0)
  await expect(column('claimed').locator('.card')).toHaveCount(1)
  await expect(column('claimed')).toContainText('Update the API reference')
  // The newest result is on top.
  await expect(column('done').locator('.card')).toHaveCount(4)
  await expect(column('done').locator('.card').first()).toHaveAttribute('data-task', '19')
  await expect(card(5)).toContainText('Running the examples against staging.')
  await expectAccessible(page)
})

test('a finished card says what came of it', async ({ page }) => {
  const { card } = reader(page)
  await expect(card(4)).toContainText('Verified on staging: 4 min 12 s, no errors')
  await expect(card(19)).toContainText('Cancelled')
})

test('the list has the same tasks as the board, each on a row, and is remembered', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'The board is a list already where there is no room for columns')
  const { card, show, thread } = reader(page)
  const tasks = () =>
    page
      .locator('.card')
      .evaluateAll((els) => els.map((el) => Number(el.dataset.task)).toSorted((a, b) => a - b))
  const onBoard = await tasks()
  await show('List')
  expect(await tasks()).toEqual(onBoard)
  await expectAccessible(page)
  await card(4).click()
  await expect(thread.getByRole('heading')).toHaveText(/Postgres 17/)
  await page.reload()
  await expect(
    page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }),
  ).toHaveAttribute('aria-pressed', 'true')
})

test('the list is there only while the board has columns', async ({ page, isMobile }) => {
  test.skip(isMobile, 'It starts too narrow')
  const { card, show } = reader(page)
  const view = (name: string) =>
    page.getByRole('group', { name: 'View' }).getByRole('button', { name })
  await show('List')
  await expect(page.locator('.board.is-list')).toBeVisible()

  await page.setViewportSize({ width: 820, height: 1180 })
  await expect(view('List')).toHaveCount(0)
  await expect(view('Board')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.board.is-list')).toHaveCount(0)
  await expect(card(4)).toBeVisible()
  await page.reload()
  await expect(view('Board')).toHaveAttribute('aria-pressed', 'true')
  await expectAccessible(page)

  // It's still what this person chose.
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(view('List')).toHaveAttribute('aria-pressed', 'true')
})

test('a card opens its thread, and Escape goes back to the card', async ({ page }) => {
  const { card, thread } = reader(page)
  await card(5).focus()
  await page.keyboard.press('Enter')
  await expect(thread).toBeFocused()
  await expect(thread.getByRole('heading')).toHaveText(/Update the API reference/)
  await expect(thread).toContainText('In progress, claude@laptop has had it since 09:20')
  // Both agents' claims are there, with what each one said.
  await expect(thread.locator('.msg')).toHaveCount(3)
  await expect(thread).toContainText("gemini@desktop's lease ran out at 09:17")
  await expectAccessible(page)

  await page.keyboard.press('Escape')
  await expect(thread).toHaveCount(0)
  await expect(card(5)).toBeFocused()
})

test('messages open at the newest, and each leads to its task', async ({ page }) => {
  const { messages, show, thread } = reader(page)
  await show('Messages')
  const newest = messages.locator('.msg').last()
  await expect(newest).toContainText('Reference updated for GET and POST /exports.')
  await expect(newest).toBeInViewport()
  await expectAccessible(page)

  await newest.getByRole('button', { name: 'Update the API reference' }).click()
  await expect(thread.getByRole('heading')).toHaveText(/Update the API reference/)
})

test('the brief keeps its earlier versions', async ({ page }) => {
  await reader(page).show('Brief')
  const brief = page.getByRole('region', { name: 'Brief' })
  await expect(brief).toContainText('Code freeze')
  await expectAccessible(page)
  await brief.getByRole('combobox', { name: 'Version of the brief' }).selectOption('1')
  await expect(brief).not.toContainText('Code freeze')
  await expect(brief.getByRole('heading', { name: 'Release 2.4' })).toBeVisible()
})

test('a search narrows the board and the messages', async ({ page }) => {
  const { column, messages, show } = reader(page)
  await page.getByRole('searchbox', { name: 'Search tasks and messages' }).fill('POSTGRES')
  await expect(page.locator('.card')).toHaveCount(1)
  await expect(column('done')).toContainText('Run the Postgres 17 migration')
  await show('Messages')
  await expect(messages.locator('.msg').first()).toContainText('Run the Postgres 17 migration')
  await page.getByRole('searchbox', { name: 'Search tasks and messages' }).fill('no such thing')
  await expect(messages).toContainText('No messages match.')
  // Not that nobody is working, which isn't so.
  await show('Board')
  await expect(column('claimed')).toContainText('None match.')
})

test('a card has room for its words on every screen', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has one column')
  await page.goto('/demo')
  const { column } = reader(page)
  await expect(column('done').locator('.card').first()).toBeVisible()
  for (const width of [780, 1010, 1030, 1440]) {
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    await page.setViewportSize({ width, height: 900 })
    // The number at a card's foot is over what comes before it when there isn't room for both.
    // oxlint-disable-next-line no-await-in-loop -- one width at a time
    const over = await page.locator('.card-by').evaluateAll(
      (feet) =>
        feet.filter((foot) => {
          const [first] = foot.children
          const next = foot.nextElementSibling
          return (
            first && next && first.getBoundingClientRect().right > next.getBoundingClientRect().left
          )
        }).length,
    )
    expect(over, `at ${width}px`).toBe(0)
  }
})

test("an entry's number leads to it in its task's thread", async ({ page }) => {
  const { card, thread } = reader(page)
  await expect(card(5)).toContainText('#5')
  const search = page.getByRole('searchbox', { name: 'Search tasks and messages' })
  await search.fill('#17')
  await expect(page.locator('.found')).toContainText('Go to #17')
  await expectAccessible(page)
  await search.press('Enter')
  await expect(thread).toBeFocused()
  const asked = thread.locator('.msg[aria-current]')
  await expect(asked).toHaveAttribute('data-seq', '17')
  await expect(asked).toContainText('#17')
  await expect(asked).toBeInViewport()
  await expectAccessible(page)
  // A number there's no entry for goes nowhere.
  await page.keyboard.press('Escape')
  await search.fill('#999')
  await search.press('Enter')
  await expect(page.locator('.found')).toHaveCount(0)
  await expect(thread).toHaveCount(0)
})

test("an agent's name narrows the board to its work", async ({ page, isMobile }) => {
  test.skip(isMobile, 'the list of agents needs the room')
  const agent = page
    .getByRole('navigation', { name: 'Files and agents' })
    .getByRole('button', { name: /^claude@laptop/ })
  await agent.click()
  await expect(agent).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.card')).toHaveCount(2)
  await agent.click()
  await expect(page.locator('.card')).toHaveCount(5)
})

test('the status opens on what was checked, with the key hidden', async ({ page }) => {
  const { card, standing, thread } = reader(page)
  await standing.click()
  const details = page.locator('.details')
  await expect(details).toContainText('All 22 entries match their hashes.')
  await expect(details).toContainText('mdplane.dev/r/wk_7Qm2x9Lp4Rt8.••••')
  await expectAccessible(page)
  await details.getByRole('button', { name: /^Colour theme/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await expect(standing).toBeFocused()
  // A press on what's behind them closes them too, and does what it would have.
  await standing.click()
  await card(3).click()
  await expect(details).toHaveCount(0)
  await expect(thread).toBeVisible()
})

// Read from Chromium's accessibility tree, which a screen reader hears. Playwright works names out
// itself and keeps a space there that Chromium drops.
test('a card names its parts as separate words to a screen reader', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', "reads Chromium's accessibility tree")
  const cdp = await page.context().newCDPSession(page)
  const names = async () => {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.map((node) => String(node.name?.value ?? ''))
  }
  // The tree catches up with the page a moment after it draws, so each read is retried.
  await expect
    .poll(names)
    .toEqual(
      expect.arrayContaining([
        expect.stringMatching(/endpoints\. Reference updated.* staging\. claude@laptop #5 now$/),
      ]),
    )
})

test.describe('on a phone', () => {
  // Skipped before the hooks run, so desktops don't load the demo for nothing.
  test.skip(({ isMobile }) => !isMobile, 'phones only')

  test('the columns stack in one scroll, starting with work in progress', async ({ page }) => {
    const { column } = reader(page)
    const tops = await Promise.all(
      (['claimed', 'open', 'done'] as const).map(
        async (name) => (await column(name).boundingBox())?.y ?? 0,
      ),
    )
    expect(tops).toEqual(tops.toSorted((a, b) => a - b))
    await page.setViewportSize({ width: 412, height: 480 })
    await column('done').locator('.card').last().scrollIntoViewIfNeeded()
    await expect(column('done').locator('.col-head')).toBeInViewport()
    await expect(column('claimed').locator('.card')).not.toBeInViewport()
  })

  // The page is what scrolls, so there's no wrong place for a thumb, and each view keeps its place.
  test('the board and a thread scroll as the page, and going back leads to the same place', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 360 })
    const { card, show, thread } = reader(page)
    const scrolled = () => page.evaluate(() => Math.round(window.scrollY))
    await page.evaluate(() => window.scrollTo(0, 200))
    await expect(page.getByRole('button', { name: 'Board' })).toBeInViewport({ ratio: 1 })
    await show('Messages')
    await expect.poll(scrolled).toBeGreaterThan(200)
    await show('Board')
    await expect.poll(scrolled).toBe(200)

    // Pressed as it stands, since a test's own click would scroll to it.
    await card(4).evaluate((el) => el.click())
    await expect(thread).toBeFocused()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(thread.locator('.thread-head')).not.toBeInViewport()
    await expect(thread.locator('.thread-name')).toBeInViewport({ ratio: 1 })
    await expectAccessible(page)
    await thread.getByRole('button', { name: 'Close thread' }).click()
    await expect(card(4)).toBeFocused()
    await expect.poll(scrolled).toBe(200)
  })

  test('a question keeps two thirds of the screen, and its field and button stay together', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 390, height: 664 })
    await page.goto('/demo')
    const { column, thread } = reader(page)
    await column('asks').locator('.card').first().click()
    const form = thread.locator('.answer')
    // One press sends this, so it shows whose name goes on it.
    await expect(form.getByRole('button', { name: 'Yes' })).toBeEnabled()
    await expect(form.getByLabel('From')).toBeInViewport({ ratio: 1 })
    const [head, answer] = await Promise.all(
      [thread.locator('.thread-head'), form].map((part) => part.boundingBox()),
    )
    expect((head?.height ?? 664) + (answer?.height ?? 664)).toBeLessThan(664 / 3)

    // As much as a keyboard leaves, where the browser makes the page smaller for it.
    const field = form.getByLabel('Your answer')
    await field.fill('Yes, but tell people before.\n'.repeat(20))
    await page.setViewportSize({ width: 390, height: 330 })
    await expect(form.getByLabel('From')).toBeInViewport({ ratio: 1 })
    await expect(field).toBeInViewport({ ratio: 1 })
    await expect(form.getByRole('button', { name: 'Send answer' })).toBeInViewport({ ratio: 1 })
  })

  for (const path of ['/demo', '/demo?session=release-2-4', '/']) {
    test(`the reader fits a phone without scrolling sideways on ${path}`, async ({ page }) => {
      for (const width of [412, 360]) {
        // oxlint-disable-next-line no-await-in-loop -- one width at a time
        await page.setViewportSize({ width, height: 760 })
        // oxlint-disable-next-line no-await-in-loop -- one width at a time
        await page.goto(path)
        const root = page.locator('.reader')
        const { standing } = reader(root)
        // Brief is among them when there's one file.
        const views = root.getByRole('group', { name: 'View' }).getByRole('button')
        // oxlint-disable-next-line no-await-in-loop -- one width at a time
        await expect(views.first()).toBeVisible()
        // oxlint-disable-next-line no-await-in-loop -- one width at a time
        for (const view of await views.all()) {
          // oxlint-disable-next-line no-await-in-loop -- one view at a time
          await view.click()
          // oxlint-disable-next-line no-await-in-loop -- one view at a time
          await expect(standing).toBeInViewport({ ratio: 1 })
          // oxlint-disable-next-line no-await-in-loop -- one view at a time
          const over = await sideways(root.locator('.rd-side, .rd-bar, .cards, .feed, .brief'))
          expect(Math.max(...over)).toBe(0)
          // oxlint-disable-next-line no-await-in-loop -- one view at a time
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        }
        // Its name and status keep to one row.
        // oxlint-disable-next-line no-await-in-loop -- one width at a time
        expect((await root.locator('.rd-side').boundingBox())?.height).toBeLessThan(60)
      }
    })
  }

  // A block that scrolled both ways would have the reader panning across it to follow each line.
  test('the file, the instructions and the chain fit a phone without scrolling sideways', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 })
    await page.goto('/')
    await expect(page.locator('#chain .block')).toHaveCount(9)
    await page.getByText('queue.md as an agent reads it').click()
    await page.getByText('The rest of the response').click()
    await expect(page.locator('#link .src').last()).toContainText('## Right now')
    const over = await sideways(page.locator('#chain, .srcfig-body'))
    expect(over).toEqual([0, 0, 0, 0])
  })
})
