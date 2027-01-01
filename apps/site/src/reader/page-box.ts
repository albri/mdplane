// The page in place of a panel. On a phone a panel is as tall as what's in it and the page scrolls, and
// the reader asks the same things of either.
import { $$ } from '../dom.ts'

export type Box = Pick<
  HTMLElement,
  | 'clientHeight'
  | 'getBoundingClientRect'
  | 'querySelector'
  | 'querySelectorAll'
  | 'scrollHeight'
  | 'scrollTop'
>

// How tall the bar at the top of a phone's screen is (`--bar` in styles/app.css).
export const BAR = 48

// Only when it's somewhere else. On an iPhone, putting the page where it already is stops a flick.
export function scrollTo(box: Pick<Element, 'scrollTop'>, top: number): void {
  if (Math.abs(box.scrollTop - top) >= 1) box.scrollTop = top
}

export const heightOf = (part: HTMLElement | undefined): number => part?.offsetHeight ?? 0

export class PageBox implements Box {
  readonly querySelector: Box['querySelector']
  readonly querySelectorAll: Box['querySelectorAll']
  private readonly panel: HTMLElement
  private readonly page: Element

  // `page` is what stands in for the page while it's on its way in.
  constructor(panel: HTMLElement, page: Element = document.documentElement) {
    this.querySelector = panel.querySelector.bind(panel)
    this.querySelectorAll = panel.querySelectorAll.bind(panel)
    this.panel = panel
    this.page = page
  }
  get scrollTop(): number {
    return this.page.scrollTop
  }
  set scrollTop(top: number) {
    // No further than it goes, or being at the end would look like being somewhere else.
    const most = this.page.scrollHeight - this.page.clientHeight
    scrollTo(this.page, Math.max(0, Math.min(top, most)))
  }
  get scrollHeight(): number {
    return this.page.scrollHeight
  }
  // The window's own height counts the room that a phone's browser leaves when it folds its bars away.
  get clientHeight(): number {
    return window.innerHeight
  }
  // What's on screen between the bars, not the panel, whose top is above it once the page has scrolled.
  getBoundingClientRect(): DOMRect {
    const thread = this.panel.closest('.thread')
    const under = thread ? $$('.answer', thread)[0] : $$('.tabs')[0]
    return new DOMRect(0, BAR, window.innerWidth, window.innerHeight - heightOf(under) - BAR)
  }
}
