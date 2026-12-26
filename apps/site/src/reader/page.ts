// What a reader needs when it is the whole page. On a phone the page scrolls in place of the panels
// (styles/app.css), going back to a view brings back what was being read there, and a thread leads to
// the next.
import { html, nothing, type TemplateResult } from 'lit-html'
import { $$ } from '../dom.ts'
import type { Task } from '../model.ts'
import { columnsOf } from './board.ts'
import { type Filter, taskMatches } from './feed.ts'
import { count } from './format.ts'
import { ICONS, type Show } from './parts.ts'

// What the reader asks of whatever scrolls.
export type Box = Pick<
  HTMLElement,
  | 'clientHeight'
  | 'getBoundingClientRect'
  | 'querySelector'
  | 'querySelectorAll'
  | 'scrollHeight'
  | 'scrollTop'
>

const { documentElement } = document

// The page, in place of a panel that it scrolls.
class PageBox implements Box {
  readonly querySelector: Box['querySelector']
  readonly querySelectorAll: Box['querySelectorAll']

  constructor(panel: HTMLElement) {
    this.querySelector = panel.querySelector.bind(panel)
    this.querySelectorAll = panel.querySelectorAll.bind(panel)
  }
  get scrollTop(): number {
    return documentElement.scrollTop
  }
  set scrollTop(top: number) {
    documentElement.scrollTop = top
  }
  get scrollHeight(): number {
    return documentElement.scrollHeight
  }
  // The window's own height counts the room that a phone's browser leaves when it folds its bars away.
  get clientHeight(): number {
    return window.innerHeight
  }
  // What's on screen, not the panel, whose top is above it once the page has scrolled.
  getBoundingClientRect(): DOMRect {
    return new DOMRect(0, 0, window.innerWidth, window.innerHeight)
  }
}

const VIEWS = '.board, .board > .col > .cards, .working, .rd-main .feed, .brief'

export class Page {
  readonly home: Element
  readonly theme: Element
  private readonly root: HTMLElement
  private place = ''
  private readonly tops = new Map<string, number[]>()

  constructor(root: HTMLElement, home: Element, theme: Element) {
    this.root = root
    this.home = home
    this.theme = theme
    // The messages hear of the page's scroll as of their own.
    document.addEventListener('scroll', () => {
      for (const feed of $$('.feed', root)) {
        if (feed.checkVisibility()) feed.dispatchEvent(new Event('scroll'))
      }
    })
  }

  // What scrolls a panel. One that an open thread hides on a phone is left alone.
  readonly boxOf = (panel: HTMLElement): Box =>
    panel.checkVisibility() && getComputedStyle(panel).overflowY === 'visible'
      ? new PageBox(panel)
      : panel

  private get boxes(): HTMLElement[] {
    return [documentElement, ...$$(VIEWS, this.root)]
  }

  // Which of the tasks in its column of the board this is, as a way to the next. After the last comes
  // the first, so one button reaches them all.
  next(task: Task, filter: Filter, show: Show): TemplateResult | typeof nothing {
    const tasks = show.model.tasks(filter.scope).filter((one) => taskMatches(one, filter))
    for (const column of Object.values(columnsOf(tasks))) {
      const at = column.findIndex(({ seq }) => seq === task.seq) + 1
      const next = column[at % column.length]
      if (at > 0 && next && next.seq !== task.seq) {
        return html`<button type="button" class="thread-next" @click=${() => show.open(next.seq)}>
          ${count(at)} of ${count(column.length)}<span class="visually-hidden">, next task</span
          >${ICONS.fold}
        </button>`
      }
    }
    return nothing
  }

  // Brings a column of the board to the top, unless there's nothing to scroll.
  show(column: string): void {
    this.root.querySelector(`.col[data-column="${column}"]`)?.scrollIntoView()
  }

  // Call before drawing.
  leave(): void {
    this.tops.set(
      this.place,
      this.boxes.map(({ scrollTop }) => scrollTop),
    )
  }

  // Call after drawing, with what's in view and the task that's open.
  arrive(shown: string, task: number | null): void {
    // On a phone an open thread takes the place of the view.
    const place = $$('.rd-main > *', this.root)[0]?.checkVisibility() ? shown : String(task)
    if (place === this.place) return
    this.place = place
    const tops = this.tops.get(place)
    for (const [i, box] of this.boxes.entries()) box.scrollTop = tops?.[i] ?? 0
  }
}
