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

// Waits for whatever is on its way in, out or to another colour.
export async function settled(page: Page): Promise<void> {
  // Something still fading has less contrast than it's drawn with, and one fade
  // can start while another runs: a tab's when it's pointed at, then when it's left. A screen on its
  // way in is a picture of the page, over it.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter(
              ({ effect }, i, all) =>
                all[i] instanceof CSSTransition ||
                (effect instanceof KeyframeEffect &&
                  effect.pseudoElement?.startsWith('::view-transition') === true),
            ).length,
      ),
    )
    .toBe(0)
}

export async function expectAccessible(page: Page): Promise<void> {
  await settled(page)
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

// Whether the page is laid out for a phone, which goes by its width.
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 760

// On a phone the files, the agents and the status are in a sheet.
export async function openSheet(page: Page): Promise<void> {
  if (isPhone(page)) await page.locator('.rd-open').click()
}

export async function pickFile(page: Page, path: string): Promise<void> {
  await openSheet(page)
  await page
    .getByRole('navigation', { name: 'Files and agents' })
    .getByRole('button', { name: path })
    .click()
}

// On a phone the board shows a status at a time.
export async function showStatus(
  page: Page,
  name: 'asks' | 'open' | 'claimed' | 'done',
): Promise<void> {
  if (!isPhone(page)) return
  const count = page.locator(`.counts [data-kind="${name}"]`)
  // Its own count again would go to the top.
  if ((await count.getAttribute('aria-pressed')) === 'true') return
  await count.click()
  await expect(count).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.peek')).toHaveCount(0)
}

// Moves a finger across the middle of the screen. Chromium takes a real touch, so there the browser
// decides what's a swipe and what's a scroll. The others can only be sent the events that one makes.
export async function swipe(page: Page, browserName: string, by: number): Promise<void> {
  // A browser hears no touch while it slides one screen over another.
  await settled(page)
  const { width = 0, height = 0 } = page.viewportSize() ?? {}
  const [y, from, steps] = [Math.round(height * 0.6), Math.round((width - by) / 2), 8]
  const at = (step: number) => Math.round(from + (by * step) / steps)
  if (browserName === 'chromium') {
    const cdp = await page.context().newCDPSession(page)
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', step?: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: step === undefined ? [] : [{ x: at(step), y }],
      })
    await touch('touchStart', 0)
    for (let step = 1; step <= steps; step++) {
      // oxlint-disable-next-line no-await-in-loop -- a finger is in one place at a time
      await touch('touchMove', step)
    }
    await touch('touchEnd')
    await cdp.detach()
  } else {
    const places = Array.from({ length: steps + 1 }, (_, step) => at(step))
    await page.evaluate(
      ([xs, clientY]) => {
        const target = document.elementFromPoint(xs[0] ?? 0, clientY)
        // There's no finger for it to follow.
        Element.prototype.setPointerCapture = () => undefined
        const send = (type: string, clientX: number) =>
          target?.dispatchEvent(
            new PointerEvent(type, {
              bubbles: true,
              pointerId: 7,
              pointerType: 'touch',
              isPrimary: true,
              clientX,
              clientY,
            }),
          )
        for (const [i, x] of xs.entries()) send(i === 0 ? 'pointerdown' : 'pointermove', x)
        send('pointerup', xs.at(-1) ?? 0)
      },
      [places, y] as const,
    )
  }
  await expect(page.locator('.peek')).toHaveCount(0)
}

// How far an element's content runs past its sides.
export const sideways = (target: Locator) =>
  target.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth))
