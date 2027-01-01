// The reader as the whole page. It opens on the view someone likes, keeps the place in each and leads
// from a thread to the next.
//
// An open task is a step in the browser's history, so Back closes it.
//
// On a phone it's laid out as an app there is (styles/app.css). The page scrolls in place of the
// panels, under a bar that never changes height. The views are tabs at the bottom, the board shows one
// status at a time, the sidebar is a sheet, and a task is a screen of its own.
import { html, nothing, render, type TemplateResult } from 'lit-html'
import { $$, heading, motionOK, onPhone, PHONE } from '../dom.ts'
import { needsAnswer, type Session, type Task } from '../model.ts'
import { columnsOf } from './board.ts'
import { taskMatches } from './feed.ts'
import { count } from './format.ts'
import { keepLayout, layout } from './layout.ts'
import { picture, RESTING } from './none.ts'
import { KINDS, nameOf } from './overview.ts'
import { BAR, type Box, heightOf, PageBox, scrollTo } from './page-box.ts'
import { icon, ICONS, type Show, spaced } from './parts.ts'
import { Reader, type ReaderOptions, type View, VIEWS } from './reader.ts'
import { countsIn, rollFrom } from './roll.ts'
import { Scroller } from './scroller.ts'
import { Sheet } from './sheet.ts'
import type { Kind } from './stack.ts'
import { LIVE } from './standing.ts'
import { type Leaf, type Side, type Spread, Swipe } from './swipe.ts'
import { threadPanel } from './thread.ts'
import { titleIn } from './words.ts'

const { documentElement } = document

const HEAD = '.thread-head > :is(h1, h2, h3, h4)'

// A task opens with its title in sight, or with the title gone and its name in the bar, never cut in
// two by it. That can take more room at the end than there are words for.
function clearTitle(page: Element, thread: HTMLElement): void {
  const under = ($$(HEAD, thread)[0]?.getBoundingClientRect().bottom ?? 0) - BAR
  if (page.scrollTop < 1 || under <= 0) return
  const top = Math.ceil(page.scrollTop + under)
  thread.style.minHeight = `${top + window.innerHeight}px`
  page.scrollTop = top
}

// Each in a place of its own, since questions come and go.
const PANELS = [
  '.board',
  ...['open', 'asks', 'claimed', 'done'].map((name) => `.col[data-column="${name}"] > .cards`),
  '.rd-main .feed',
  '.brief',
]

const BACK = icon('M10 3.5L5.5 8l4.5 4.5')
const TABS: Record<View, TemplateResult> = {
  overview: icon('M8 1.8l5.4 3.1v6.2L8 14.2l-5.4-3.1V4.9zM2.6 4.9L8 8l5.4-3.1M8 8v6.2'),
  board: icon('M2.5 2.8h4.2v10.4H2.5zM9.3 2.8h4.2v6.4H9.3z'),
  messages: icon('M2.5 3h11v7.6H7.6L4.6 13.2v-2.6H2.5z'),
  brief: icon('M3.5 2h9v12h-9zM6 5.5h4M6 8.5h4'),
}

// What a place in the browser's history has open, and the task it was opened from, if it was one.
type Opened = { task: number; from: number | null }
function opened(): Opened | null {
  const state: Opened | null = history.state
  return state?.task === undefined ? null : state
}

export class PageReader extends Reader {
  private readonly sheet: Sheet
  private readonly swipe: Swipe
  // The mark in the link home, again, since a phone has the link in its sheet.
  private readonly mark: Node | undefined
  private place = ''
  private readonly tops = new Map<string, number[]>()
  // The status a phone's board shows, once there's something to show, and what was in view then.
  private kind: Kind | null = null
  private chosenFor = ''
  // What was in view when the counts were last drawn.
  private countedFor = ''
  // The tasks that the open one stood with when it was opened. They stay beside it while it's answered
  // or finished, so there's no losing count.
  private line: number[] = []
  // Whether the browser's history is on its way to what's already on screen.
  private catching = false

  constructor(
    root: HTMLElement,
    page: NonNullable<ReaderOptions['page']>,
    options: Pick<ReaderOptions, 'onPick'> = {},
  ) {
    super(root, {
      page,
      onPick: (scope) => {
        // It can be a step in the history too, which isn't one back from an open task.
        this.catching = true
        options.onPick?.(scope)
        this.catching = false
      },
    })
    this.mark = page.home.querySelector('svg')?.cloneNode(true)
    this.sheet = new Sheet(root)
    this.swipe = new Swipe(root, (target) => this.spread(target))
    // It puts each view back where it was itself.
    history.scrollRestoration = 'manual'
    window.addEventListener('popstate', (event) => this.travel(event))
    window.matchMedia(PHONE).addEventListener('change', () => this.paint())
    document.addEventListener('scroll', () => {
      // The messages hear of the page's scroll as of their own.
      for (const feed of $$('.feed', root)) {
        if (feed.checkVisibility()) feed.dispatchEvent(new Event('scroll'))
      }
      this.nameTask()
      // Safari shows the page's own colour past either end of it, so that's the bar's above and the
      // tabs' below (styles/app.css). Pulled past the top, a page is at less than 0, so this holds
      // for one that's too short to scroll too.
      const most = documentElement.scrollHeight - window.innerHeight
      documentElement.toggleAttribute('data-low', window.scrollY > most / 2)
    })
  }

  override load(session: Session, scope = ''): void {
    super.load(session, scope)
    this.view = layout()
    this.kind = null
    this.line = []
    // A phone drops pages it isn't showing, and loads them again on the way back. So does a reload.
    const task = opened()?.task ?? null
    if (task !== null && this.model.task(task)) super.open(task)
  }

  override setView(view: View, file?: string): void {
    // Its own tab starts a view again. Another is as it was left.
    if (view !== this.view && file === undefined) this.turnTo(view)
    else {
      super.setView(view, file)
      if (onPhone() && view !== 'messages') this.toTop()
    }
    keepLayout(view)
  }

  private toTop(): void {
    window.scrollTo({ top: 0, behavior: motionOK() ? 'smooth' : 'instant' })
  }

  /* ---------- a task, as a step in the browser's history ---------- */

  override open(task: number): void {
    const from = this.task
    if (from === null) this.line = this.columnWith(task)
    super.open(task)
    if (onPhone() && from === null) this.slide('in', () => this.paint())
  }

  protected override close(): void {
    const back = opened()?.task === this.task
    if (back) history.back()
    // On a phone that does the rest, in `travel`. Anywhere else the task closes at once, and the
    // history catches up.
    if (back && onPhone()) return
    this.catching = back
    super.close()
  }

  // Back or forward, from the browser's button, the edge of the screen or the way back in a thread.
  private travel({ hasUAVisualTransition }: PopStateEvent): void {
    const task = opened()?.task ?? null
    if (this.catching) {
      // A window that was as narrow as a phone can have one task behind another.
      if (task !== null && this.task === null) history.back()
      else {
        this.catching = false
        this.paint()
      }
      return
    }
    if (task === this.task) return
    const from = this.task
    // Safari has already slid the page across by the time it says so.
    const slide = (way: 'in' | 'out', update: () => void) =>
      hasUAVisualTransition || !onPhone() ? update() : this.slide(way, update)
    if (task !== null && this.model.task(task)) {
      super.open(task)
      slide(from === null ? 'in' : 'out', () => this.paint())
    } else if (from !== null) {
      slide('out', () => {
        super.close()
        if (!onPhone()) return
        const { activeElement } = document
        // Turning to another task may have led to one that's off the screen.
        if (activeElement instanceof HTMLElement && activeElement.matches('.card')) {
          const card = activeElement.getBoundingClientRect()
          const area = new PageBox(activeElement).getBoundingClientRect()
          if (card.bottom < area.top || card.top > area.bottom) {
            activeElement.scrollIntoView({ block: 'nearest' })
          }
        }
        // Its card can be under another status by now, where there's nothing to focus.
        else if (activeElement === document.body) $$('.rd-main', this.root)[0]?.focus()
      })
    }
  }

  // Draws a change of screen as one sliding over the other, where the browser can.
  private slide(way: 'in' | 'out', update: () => void): void {
    if (!('startViewTransition' in document) || !motionOK() || document.hidden) {
      update()
      return
    }
    // Drawn before then, the new screen would be in the picture taken of the old one.
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = 0
    documentElement.dataset.slide = way
    const { ready, finished } = document.startViewTransition(() => {
      this.frame = null
      update()
    })
    // One that's cut short by the next has nothing to say.
    ready.catch(() => undefined)
    finished
      .catch(() => undefined)
      .finally(() => {
        if (documentElement.dataset.slide === way) delete documentElement.dataset.slide
      })
  }

  // The tasks that share a column of the board with this one, in its order.
  private columnWith(task: number): number[] {
    const columns = Object.values(this.columns).map((tasks) => tasks.map(({ seq }) => seq))
    return columns.find((tasks) => tasks.includes(task)) ?? []
  }

  private get columns(): ReturnType<typeof columnsOf> {
    const { filter, model } = this
    return columnsOf(model.tasks(filter.scope).filter((task) => taskMatches(task, filter)))
  }

  // The tasks to go through from this one. On a wide screen the board is there to see, so they're the
  // ones it shows now.
  private beside(task: number): number[] {
    return onPhone() && this.line.includes(task)
      ? this.line.filter((seq) => this.model.has(seq))
      : this.columnWith(task)
  }

  protected override tools(task: Task, show: Show): TemplateResult {
    const next = this.next(task, show)
    if (!onPhone()) return html`${next} ${super.tools(task, show)}`
    const view = VIEWS[this.showing(this.scope)]
    const from = this.model.task(opened()?.from ?? 0)
    return html`<button
        type="button"
        class="thread-back"
        aria-label=${`Back to ${from ? titleIn(from.body) : view}`}
        @click=${() => this.close()}
      >
        ${BACK}${from ? `#${from.seq}` : view}
      </button>
      <p class="thread-name" aria-hidden="true">${titleIn(task.body)}</p>
      ${next}`
  }

  // Which of the tasks in its column this is, as a way to the next. After the last comes the first, so
  // one button reaches them all.
  private next({ seq }: Task, show: Show): TemplateResult | typeof nothing {
    const line = this.beside(seq)
    const at = line.indexOf(seq) + 1
    const next = line[at % line.length]
    if (at === 0 || next === undefined || next === seq) return nothing
    const go = () => {
      if (onPhone()) this.swipe.turn(this.threadParts, this.threadOf(next), 1)
      else show.open(next)
    }
    return html`<button type="button" class="thread-next" @click=${go}>
      ${count(at)} of ${count(line.length)}<span class="visually-hidden">, next task</span
      >${ICONS.fold}
    </button>`
  }

  protected override showFor(scope: string): Show {
    const { model } = this
    return {
      ...super.showFor(scope),
      none: (what, words) => {
        const resting = model.agents().slice(0, RESTING)
        const orders = resting.map(({ name }) => model.orderOf(name))
        return html`${picture(what, orders)}<span>${words}</span>`
      },
    }
  }

  /* ---------- the bar, the tabs and the sheet ---------- */

  protected override side(name: unknown, lists: unknown, foot: unknown): TemplateResult {
    const { agent, model, page, scope, session, status } = this
    if (!onPhone() || !session) return super.side(name, lists, foot)
    // The only file there is says less than the workspace's own name, if it has one.
    const file = session.name && model.paths.length === 1 ? '' : /[^/]*\/?$/.exec(scope)?.[0]
    const where =
      agent === null ? file || (session.name ?? session.workspaceId) : model.shortName(agent)
    const live = session.mode === 'live'
    return html`<header class="rd-side">
      ${heading(
        this.level,
        html`<button type="button" class="rd-open" aria-haspopup="dialog" @click=${this.sheet.open}>
          ${this.mark}
          <span class="rd-where">${where}</span>
          ${ICONS.down}<span class="visually-hidden">, files and agents</span>
        </button>`,
      )}
      ${
        live
          ? html`<span class="rd-state" data-status=${status}
              >${status === 'live' ? nothing : LIVE[status]}</span
            >`
          : nothing
      }
      ${this.sheet.template(
        'Files and agents',
        html`<div class="sheet-head">
            <p class="sheet-name">${session.name ?? session.workspaceId}</p>
            ${foot}
          </div>
          ${lists} ${page?.home}`,
        () => {
          this.detailed = false
          this.draw()
        },
      )}
    </header>`
  }

  protected override tab(view: View): unknown {
    if (!onPhone()) return super.tab(view)
    const asks = view === 'board' ? this.model.tasks(this.scope).filter(needsAnswer).length : 0
    return html`${TABS[view]}<span>${super.tab(view)}</span>${
      asks > 0
        ? html`<em>${count(asks)}<span class="visually-hidden"> waiting for an answer</span></em>`
        : nothing
    }`
  }

  // The bar over a task names it once its title has scrolled away.
  private nameTask(): void {
    const title = onPhone() && this.task !== null ? $$(HEAD, this.root)[0] : undefined
    const past = title !== undefined && title.getBoundingClientRect().bottom <= BAR
    this.root.toggleAttribute('data-past', past)
  }

  /* ---------- the board, a status at a time ---------- */

  private get onBoard(): boolean {
    return onPhone() && this.model.paths.length > 0 && this.showing(this.scope) === 'board'
  }

  // It starts at the first with anything in it. After that it's someone's to change, unless what's in
  // view has changed and left nothing there.
  private choose(): void {
    if (!this.onBoard) return
    const { columns, inView, kind } = this
    const gone = kind !== null && columns[kind].length === 0
    if (kind === null || (gone && (kind === 'asks' || inView !== this.chosenFor))) {
      this.kind = KINDS.find((one) => columns[one.kind].length > 0)?.kind ?? null
    }
    this.chosenFor = inView
  }

  // What's been asked for, which is as much a reason for a count to change as work is.
  private get inView(): string {
    const { agent, query, scope } = this.filter
    return [scope, agent, query].join('\n')
  }

  // The statuses to go through sideways.
  private get kinds(): Kind[] {
    const { asks } = this.columns
    return KINDS.map(({ kind }) => kind).filter((kind) => kind !== 'asks' || asks.length > 0)
  }

  protected override content(
    session: Session,
    scope: string,
    shown: string,
    show: Show,
  ): TemplateResult {
    const content = super.content(session, scope, shown, show)
    if (!this.onBoard) return content
    const { columns, kind: now } = this
    return html`<div class="ov-counts counts" role="group" aria-label="Show on the board">
        ${KINDS.map(
          (one) =>
            html`<button
              type="button"
              data-kind=${one.kind}
              aria-pressed=${String(one.kind === now)}
              ?disabled=${one.kind === 'asks' && columns.asks.length === 0}
              @click=${() => this.turnToKind(one.kind)}
            >
              <i></i><b>${count(columns[one.kind].length)}</b><span>${spaced(nameOf(one))}</span>
            </button>`,
        )}
      </div>
      ${content}`
  }

  private turnToKind(kind: Kind): void {
    const { kinds } = this
    if (kind === this.kind) this.toTop()
    else {
      const side = this.kind && kinds.indexOf(kind) < kinds.indexOf(this.kind) ? -1 : 1
      this.swipe.turn(this.boardParts, this.boardOf(kind), side)
    }
  }

  /* ---------- what a swipe turns to ---------- */

  private get boardParts(): HTMLElement[] {
    return $$('.rd-view > .board', this.root)
  }

  private get threads(): HTMLElement[] {
    return $$('.rd-frame > .thread', this.root)
  }

  private get threadParts(): HTMLElement[] {
    return $$('.rd-frame > .thread > :not(.thread-tools)', this.root)
  }

  private spread(target: Element): Spread | null {
    const { kind, task } = this
    if (!onPhone()) return null
    if (task !== null) {
      const line = this.beside(task)
      const beside = (side: Side) => {
        const next = line[line.indexOf(task) + side]
        return next === undefined ? null : this.threadOf(next)
      }
      return target.closest('.thread') && { parts: this.threadParts, beside }
    }
    if (!this.onBoard || !kind || !target.closest('.rd-view')) return null
    const { kinds } = this
    const beside = (side: Side) => {
      const next = kinds[kinds.indexOf(kind) + side]
      return next === undefined ? null : this.boardOf(next)
    }
    return { parts: this.boardParts, beside }
  }

  // Something drawn over the page, for as long as it's on its way in.
  private lay(content: TemplateResult, top: number): HTMLElement {
    const sheet = document.createElement('div')
    sheet.className = 'peek'
    sheet.inert = true
    sheet.style.top = `${documentElement.scrollTop}px`
    sheet.style.height = `${window.innerHeight}px`
    render(content, sheet)
    this.root.append(sheet)
    sheet.scrollTop = top
    return sheet
  }

  private threadOf(seq: number): Leaf {
    const { answers, id, level, model, session } = this
    return {
      draw: () => {
        const talk = new Scroller(() => undefined)
        const task = model.task(seq)
        if (!task || !session) return this.lay(html``, 0)
        this.start(talk, seq)
        const thread = threadPanel(model, task, talk, this.showFor(this.scope), {
          id: `${id}-peek`,
          level: level + 1,
          answer: answers.template(session, task, () => undefined),
          tools: nothing,
        })
        const sheet = this.lay(thread, 0)
        // Where it'll be once it's there: at the question, the result or the newest message.
        for (const feed of $$('.feed', sheet)) talk.settle(new PageBox(feed, sheet))
        for (const panel of $$('.thread', sheet)) clearTitle(sheet, panel)
        return sheet
      },
      go: () => {
        // Back still leads to where the first one was opened.
        history.replaceState({ from: null, ...opened(), task: seq }, '')
        super.open(seq)
        this.paint()
      },
    }
  }

  private boardOf(kind: Kind): Leaf {
    const { filter, id, level, root } = this
    const place = this.placeOf(kind)
    const { scrollTop } = documentElement
    const strip = heightOf($$('.rd-view > .counts', root)[0])
    // The counts stay as they are, in sight or not, so the cards go to their own place only under a
    // bar that has them scrolled away.
    const tucked = scrollTop >= strip
    const top = tucked ? Math.max(strip, this.tops.get(place)?.[0] ?? 0) : scrollTop
    return {
      draw: () => {
        const board = this.board.template(this.columns[kind], this.showFor(filter.scope), {
          id: `${id}-peek`,
          level: level + 1,
          filtered: filter.agent !== null || filter.query !== '',
        })
        const from = (this.boardParts[0]?.getBoundingClientRect().top ?? 0) + scrollTop
        const sheet = this.lay(
          html`<div class="rd-view" data-view="board" data-status=${kind} ?data-tucked=${tucked}>
            ${board}
          </div>`,
          0,
        )
        for (const view of $$('.rd-view', sheet)) view.style.paddingTop = `${from}px`
        sheet.scrollTop = top
        return sheet
      },
      aim: () => {
        for (const button of $$('.rd-view > .counts button', root)) {
          button.setAttribute('aria-pressed', String(button.dataset.kind === kind))
        }
      },
      go: () => {
        this.tops.set(place, [top])
        this.tucked = tucked
        this.kind = kind
        this.paint()
      },
    }
  }

  /* ---------- keeping each view's place ---------- */

  // Whether the counts over the board have scrolled away, which needs room even over a few cards.
  private tucked = false

  // What scrolls a panel. One that an open thread hides on a phone is left alone.
  protected override boxOf(panel: HTMLElement): Box {
    return panel.checkVisibility() && getComputedStyle(panel).overflowY === 'visible'
      ? new PageBox(panel)
      : panel
  }

  private get boxes(): Array<HTMLElement | undefined> {
    return [documentElement, ...PANELS.map((panel) => $$(panel, this.root)[0])]
  }

  private placeOf(kind: Kind | null): string {
    return `${this.shown}\n${kind}`
  }

  // Which screen this is. On a phone an open thread takes the place of the view, and so does another
  // status on the board.
  private get here(): string {
    if (onPhone() && this.task !== null) return String(this.task)
    return this.onBoard ? this.placeOf(this.kind) : this.shown
  }

  protected override paint(): void {
    if (this.session) {
      const { task } = this
      // So Back leads out of a task, and not out of the workspace.
      const was = opened()
      const from = was?.task ?? null
      if (from !== task && !this.catching) {
        // With the board beside it, however many are read are one step back.
        if (was && task !== null && !onPhone()) history.replaceState({ ...was, task }, '')
        else history.pushState(task === null ? null : { task, from }, '')
      }
      this.choose()
    }
    const turned = this.here !== this.place
    // Another screen's cards aren't these somewhere else, and what's on its way in has the same ones.
    if (turned || this.swipe.turning) this.drawn = ''
    const { countedFor, inView, root } = this
    const counts = countsIn(root)
    super.paint()
    // Only work rolls them. Someone who's searching knows why they changed.
    if (inView === countedFor) rollFrom(counts, root)
    this.countedFor = inView
    if (turned && onPhone()) {
      for (const thread of this.threads) clearTitle(documentElement, thread)
    }
    this.nameTask()
  }

  protected override leave(): void {
    this.tops.set(
      this.place,
      this.boxes.map((box) => box?.scrollTop ?? 0),
    )
  }

  protected override arrive(): void {
    const { here, kind, onBoard } = this
    for (const view of $$('.rd-main > .rd-view', this.root)) {
      view.dataset.status = onBoard ? (kind ?? 'claimed') : ''
      view.toggleAttribute('data-tucked', onBoard && this.tucked)
    }
    if (here === this.place) return
    this.place = here
    for (const thread of this.threads) thread.style.minHeight = ''
    const tops = this.tops.get(here)
    for (const [i, box] of this.boxes.entries()) if (box) scrollTo(box, tops?.[i] ?? 0)
  }
}
