import { AxeBuilder } from '@axe-core/playwright'
import { test as base, expect, type Locator, type Page } from '@playwright/test'

// Firefox logs an error when it skips the fade from one page to the next, as it can in a test, where
// a page may count as hidden. The browser starts the fade, so there's nothing for a page to catch.
const SKIPPED_FADE = 'InvalidStateError: Skipped ViewTransition due to document being hidden'

type Layout = 'overview' | 'board' | 'list'

// Every test fails on a console error, which includes any content security policy or Trusted
// Types violation, and on an uncaught exception. A page's own status, like the 404 page's, is
// for the test to check.
export const test = base.extend<{ errors: string[]; failing: RegExp[]; opensOn: Layout }>({
  // The view the reader opens on. Most tests read the board, and someone new gets the overview.
  opensOn: ['board', { option: true }],
  page: async ({ page, opensOn }, use) => {
    await page.addInitScript((view) => {
      try {
        // Only the first time, so the reader can remember another.
        if (localStorage.getItem('mdplane-layout') === null) {
          localStorage.setItem('mdplane-layout', view)
        }
      } catch {
        // A blank page has nowhere to keep it.
      }
    }, opensOn)
    await use(page)
  },
  // Requests a test makes fail on purpose. The browser logs each failure as a console error.
  failing: [[], { option: true }],
  errors: [
    async ({ page, failing }, use) => {
      const errors: string[] = []
      const report = (error: string) => {
        if (!error.includes(SKIPPED_FADE)) errors.push(error)
      }
      page.on('console', (message) => {
        const failed = message.text().startsWith('Failed to load resource')
        const { url } = message.location()
        // The page's own URL, which the reader also asks for to learn whether its link still works.
        const own = url === page.url().replace(/#.*$/, '')
        const expected = failed && (own || failing.some((r) => r.test(url)))
        if (message.type() === 'error' && !expected) report(message.text())
      })
      page.on('pageerror', (error) => report(error.message))
      await use(errors)
      expect(errors).toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

export async function expectAccessible(page: Page): Promise<void> {
  // Something still fading has less contrast than it's drawn with, and one fade
  // can start while another runs: a tab's when it's pointed at, then when it's left.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.getAnimations().filter((animation) => animation instanceof CSSTransition).length,
      ),
    )
    .toBe(0)
  const { violations, incomplete } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze()
  expect(violations.map(({ id, nodes }) => ({ id, targets: nodes.map((n) => n.target) }))).toEqual(
    [],
  )
  // Text in the same colour as what's behind it is only something for a person to check, says axe.
  const unseen = incomplete
    .flatMap(({ nodes }) => nodes)
    .filter(({ any }) => any.some(({ data }) => data?.messageKey === 'equalRatio'))
  expect(unseen.map(({ target }) => target)).toEqual([])
}

export type View = 'Overview' | 'Board' | 'List' | 'Messages' | 'Brief'

// The reader's parts, found as someone using it finds them.
export const reader = (root: Page | Locator) => ({
  // Whether it's live.
  status: root.locator('.live'),
  // What the history check found, in a few words.
  checked: root.locator('.standing-note'),
  // The button both are on, which opens the details.
  standing: root.locator('.standing'),
  said: root.locator('.reader > [role="status"], :scope > [role="status"]'),
  column: (name: 'asks' | 'open' | 'claimed' | 'done') =>
    root.locator(`.col[data-column="${name}"]`),
  card: (task: number) => root.locator(`.card[data-task="${task}"]`),
  thread: root.locator('.thread'),
  messages: root.getByRole('region', { name: 'Messages' }),
  show: (view: View) =>
    root.getByRole('group', { name: 'View' }).getByRole('button', { name: view }).click(),
})

// Picks a file from the sidebar, or from the menu that takes its place on a phone.
export async function pickFile(page: Page, path: string): Promise<void> {
  const menu = page.getByRole('combobox', { name: 'File' })
  if (await menu.isVisible()) await menu.selectOption(path)
  else {
    await page
      .getByRole('navigation', { name: 'Files and agents' })
      .getByRole('button', { name: path })
      .click()
  }
}

// How far an element's content runs past its sides.
export const sideways = (target: Locator) =>
  target.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth))
