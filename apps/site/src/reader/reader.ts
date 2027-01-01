// The reader: a workspace as a board of tasks, a feed of messages and each file's brief, with a
// thread for one task beside them. Everything renders through lit-html, so text from the log is
// escaped by construction.
import type { Entry, LogItem } from '@mdplane/contract/core'
import { html, nothing, render, type TemplateResult } from 'lit-html'
import { keyed } from 'lit-html/directives/keyed.js'
import { $$, clock, dateTime, dayName, heading } from '../dom.ts'
import {
  describe,
  folderOf,
  inScope,
  isEntry,
  type LiveStatus,
  Model,
  type Session,
  type Task,
  titleOf,
} from '../model.ts'
import { switchNotifications } from '../notify.ts'
import { Answers } from './answer.ts'
import { Board } from './board.ts'
import { brief } from './brief.ts'
import { Looked } from './looked.ts'
import { feed, type Filter, numberIn, type Row, taskMatches, thread } from './feed.ts'
import { plural } from './format.ts'
import { HistoryCheck } from './history-check.ts'
import { messages } from './messages.ts'
import { arrive, moveFrom, placesIn } from './motion.ts'
import { type Kind, Overview } from './overview.ts'
import type { Box } from './page-box.ts'
import { ICONS, searchField, type Show } from './parts.ts'
import { Scroller } from './scroller.ts'
import { filePicker, type Pick, Sidebar } from './sidebar.ts'
import { alarm, details, LIVE, standing } from './standing.ts'
import { threadPanel } from './thread.ts'

export const VIEWS = {
  overview: 'Overview',
  board: 'Board',
  list: 'List',
  messages: 'Messages',
  brief: 'Brief',
} as const
export type View = keyof typeof VIEWS
export const isView = (name = ''): name is View => Object.hasOwn(VIEWS, name)

// Narrower than this the board is one column (styles/reader.css), so it and the list would be the
// same thing twice.
const ONE_COLUMN = 1020

export type ReaderOptions = {
  // The level of the workspace's name. The reader's other headings nest under it.
  level?: number
  // For a reader that is the whole page (page.ts): the page's link home and its theme button, which
  // move into the reader.
  page?: { home: Element; theme: Element }
  // Called when someone picks a file or a folder, or everything.
  onPick?: (scope: string) => void
}

// The entries that end a claim or follow it, which are the ones worth opening a thread at.
const ENDS = new Set(['response', 'stuck', 'answer', 'cancel'])

let readers = 0

export class Reader {
  readonly root: HTMLElement
  protected readonly id = `rd${++readers}`
  protected readonly level: number
  protected readonly page: ReaderOptions['page']
  private readonly onPick: (scope: string) => void
  protected session: Session | null = null
  protected model = new Model([])
  private check: HistoryCheck | null = null
  protected status: LiveStatus = 'connecting'
  private time = clock()
  private day = dayName()
  private date = dateTime()

  protected view: View = 'board'
  private narrow = false
  // The file or folder asked for. It may not be there yet, or any more.
  private asked = ''
  protected agent: string | null = null
  private query = ''
  private version: number | null = null
  protected task: number | null = null
  private sought: number | null = null
  private expanded = new Set<number>()
  private looked = new Looked(null, 0)
  protected detailed = false
  private notice: string | null = null
  private announcement = ''

  protected readonly answers: Answers
  private readonly overview = new Overview()
  protected readonly board: Board
  private readonly sidebar: Sidebar
  private readonly feed: Scroller
  private readonly talk: Scroller
  private rows: { key: string; list: Row[] } = { key: '', list: [] }
  // Drawing waits for the next frame, so a burst of entries draws once.
  protected frame: number | null = null
  // What the last draw showed, and what was open beside it. Cards move only between draws of the same
  // thing, not to make room for a thread.
  protected drawn = ''
  // Entries that have arrived since the last draw.
  private arrived: Entry[] = []
  // What to focus once the next draw has put it there.
  private focus: string | null = null

  constructor(root: HTMLElement, { level = 1, page, onPick }: ReaderOptions = {}) {
    this.root = root
    this.level = level
    this.page = page
    this.onPick = onPick ?? (() => undefined)
    const draw = () => this.draw()
    this.answers = new Answers(draw)
    this.board = new Board(draw)
    this.sidebar = new Sidebar(draw)
    this.feed = new Scroller(draw)
    this.talk = new Scroller(draw)
    root.classList.add('reader')
    // Safari doesn't focus a button it's clicked on, so the key can come from the page itself.
    document.addEventListener('keydown', ({ key, target }) => {
      if (key !== 'Escape' || !(target instanceof Node)) return
      if (target !== document.body && !root.contains(target)) return
      if (this.detailed) this.toggleDetails('.standing')
      else if (this.task !== null) this.close()
    })
    // The details float over the reader, so a press anywhere else puts them away.
    root.addEventListener('pointerdown', ({ target }) => {
      if (!this.detailed || !(target instanceof Element)) return
      if (!target.closest('.details, .standing')) this.toggleDetails()
    })
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.looked.leave(this.model.last, Date.now())
      else this.looked.back(this.model.last, Date.now())
      this.draw()
    })
    // Known before the first draw, so the list never shows where it shouldn't.
    const narrow = () => root.clientWidth < ONE_COLUMN
    this.narrow = narrow()
    new ResizeObserver(() => {
      if (narrow() === this.narrow) return
      this.narrow = narrow()
      this.paint()
    }).observe(root)
    // A workspace can take a while to arrive, so the frame doesn't wait for it.
    this.draw()
  }

  load(session: Session, scope = ''): void {
    this.session = session
    this.model = session.opening ?? new Model(session.log, { live: session.mode === 'live' })
    this.time = clock(session.timeZone)
    this.day = dayName(session.timeZone)
    this.date = dateTime(session.timeZone)
    this.check = new HistoryCheck(session, () => this.draw())
    this.looked = new Looked(this.check.seen, this.model.last)
    this.view = 'board'
    this.agent = null
    this.query = ''
    this.task = null
    this.sought = null
    this.expanded = new Set()
    this.notice = null
    this.announcement = ''
    this.rows.key = ''
    this.drawn = ''
    this.arrived = []
    this.show(scope)
    this.draw()
    void this.check.run()
  }

  // The whole log is here, so what was shown until now gives way to it.
  complete(log: LogItem[]): void {
    const { session } = this
    if (!session) return
    const last = log.at(-1)?.seq ?? 0
    session.log = [...log, ...session.log.filter(({ seq }) => seq > last)]
    session.opening = null
    this.count(-1)
    this.model = new Model(session.log, { live: true })
    this.rows.key = ''
    this.count(1)
    this.draw()
    void this.check?.run()
  }

  // Takes the rows there are from what the panels go by, or adds them. So around a change, it tells
  // each panel how many came in above, even one that isn't on screen and has missed some since.
  private count(sign: 1 | -1): void {
    const { filter, model, shown, task } = this
    this.feed.grow(sign * this.rowsFor(filter, shown).length)
    const open = task === null ? null : model.task(task)
    if (open) this.talk.grow(sign * thread(model, open).length)
  }

  // The log's next item arrived.
  append(item: LogItem): void {
    if (!this.session) return
    this.session.log.push(item)
    this.model.add(item)
    if (isEntry(item) && !this.model.renewals.has(item.seq) && inScope(this.scope, item.path)) {
      this.announcement = `${describe(item)}.`
      this.arrived.push(item)
    }
    this.draw()
    void this.check?.run()
  }

  // Shows a file, a folder ending in a slash, or everything.
  show(scope: string): void {
    if (scope === this.asked) return
    this.asked = scope
    this.version = null
    this.restart()
  }

  // How the live stream is doing. Losing it, getting it back and its end are said aloud too.
  connection(status: LiveStatus): void {
    const was = this.status
    if (status === was) return
    this.status = status
    if (was === 'live' || (was === 'reconnecting' && status !== 'connecting')) {
      this.announcement = LIVE[status]
    }
    this.draw()
  }

  // Shows a message in place of the workspace, such as why it can't be shown.
  say(notice: string): void {
    this.notice = notice
    this.draw()
  }

  // Ages and leases run on with no entry to say so, so a live reader redraws now and then, and
  // when a body it asked for arrives.
  refresh(): void {
    this.draw()
  }

  // Every task the link can see, whatever is in view.
  get tasks(): Task[] {
    return this.model.tasks()
  }

  // What's in view. A workspace with one file shows that file, since its brief is worth a look.
  get scope(): string {
    const { paths } = this.model
    const [only] = paths
    if (paths.length === 1 && only) return only
    return paths.some((path) => inScope(this.asked, path)) ? this.asked : ''
  }

  private readonly pick = (pick: Pick): void => {
    if ('scope' in pick) {
      this.agent = null
      this.show(pick.scope)
      this.onPick(pick.scope)
    } else {
      this.agent = pick.agent
    }
    this.restart()
  }

  // A brief is one file's, so it needs one unless there's a file in view.
  setView(view: View, file?: string): void {
    this.restart()
    this.turnTo(view, file)
  }

  protected turnTo(view: View, file?: string): void {
    this.view = view
    if (file !== undefined) this.asked = file
    // The brief is one file's, so it stays on that file even if more arrive.
    if (view === 'brief') this.asked = this.scope
    this.sought = null
    this.draw()
  }

  private search(query: string): void {
    this.query = query
    this.restart()
  }

  // What the views list has changed, so each starts from its beginning.
  private restart(): void {
    this.sought = null
    this.board.reset()
    this.feed.reset()
    this.draw()
  }

  open(task: number): void {
    if (task !== this.task) {
      this.talk.reset()
      this.start(this.talk, task)
    }
    this.task = task
    this.looked.open(task)
    this.sought = null
    // The panel is far from the card in the page, so focus follows the eye to it.
    this.focus = '.thread'
    this.draw()
  }

  // A result or a question is what there is to read, and it can be long, so a thread starts there.
  protected start(talk: Scroller, task: number): void {
    const { turn } = this.model.task(task) ?? {}
    if (turn && ENDS.has(turn.type)) talk.seek(turn.seq)
  }

  // Shows an entry where it was posted: in its task's thread, or else among the messages.
  private readonly go = (seq: number): void => {
    const { model } = this
    const entry = model.entry(seq)
    if (!entry) return
    const task = entry.type === 'task' ? seq : entry.ref
    if (task !== null && model.has(task)) {
      this.open(task)
      this.talk.seek(seq)
    } else {
      // Whatever narrows the messages could leave it out.
      if (!inScope(this.scope, entry.path)) this.pick({ scope: entry.path })
      this.agent = null
      this.query = ''
      this.task = null
      this.view = 'messages'
      this.restart()
      this.feed.seek(seq)
      this.focus = '.rd-main .feed'
    }
    this.sought = seq
    this.announcement = `#${seq}. ${describe(entry)}.`
    this.draw()
  }

  protected close(): void {
    const card = `:is(.card, .ov-list button)[data-task="${this.task}"]`
    this.task = null
    // At once, not in the next frame, or it would take the focus from a search typed straight after.
    this.paint()
    const next = this.root.querySelector(card) ?? this.root.querySelector('.rd-main')
    if (next instanceof HTMLElement) next.focus({ preventScroll: true })
  }

  // The tasks of a kind, on the board. It isn't a choice of view to open on next time.
  protected list(kind: Kind): void {
    this.view = 'board'
    this.paint()
    this.root.querySelector<HTMLElement>(`[data-column="${kind}"] .card`)?.focus()
  }

  private toggleDetails(focus: string | null = null): void {
    this.detailed = !this.detailed
    this.focus = focus
    this.draw()
    if (this.detailed) void this.askEnd()
  }

  // The end it was loaded with stands if the server can't be asked.
  private async askEnd(): Promise<void> {
    const { session } = this
    if (!session?.end) return
    session.expiresAt = await session.end().catch(() => session.expiresAt)
    this.draw()
  }

  protected draw(): void {
    if (this.frame !== null) return
    this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.paint()
    })
  }

  protected paint(): void {
    const { session, scope, shown } = this
    const drawn = [shown, this.task, this.detailed].join('\n')
    const places = drawn === this.drawn ? placesIn(this.root, (panel) => this.boxOf(panel)) : null
    this.drawn = drawn
    this.leave()
    this.feed.measure()
    this.talk.measure()
    render(session ? this.template(session, scope, shown) : this.bare(), this.root)
    this.arrive()
    this.feed.settle($$('.rd-main .feed', this.root).map((panel) => this.boxOf(panel))[0])
    this.talk.settle($$('.thread .feed', this.root).map((panel) => this.boxOf(panel))[0])
    this.overview.settle(this.root)
    if (places) {
      moveFrom(places, this.arrived, this.root)
      arrive(this.arrived, this.root)
    }
    this.arrived = []
    if (this.focus) {
      this.root.querySelector<HTMLElement>(this.focus)?.focus({ preventScroll: true })
      this.focus = null
    }
  }

  // What scrolls a panel, which on a page of its own can be the page.
  protected boxOf(panel: HTMLElement): Box {
    return panel
  }

  // Called just before a draw and just after, for a page that keeps each view's place.
  protected leave(): void {}
  protected arrive(): void {}

  protected showFor(scope: string): Show {
    const { model } = this
    const folder = folderOf(scope)
    return {
      model,
      now: model.now,
      time: this.time,
      day: this.day,
      place: (path) => (path === scope ? '' : path.slice(folder.length)),
      isNew: (task) => this.looked.isNew(task),
      current: this.task,
      open: (task) => this.open(task),
      sought: this.sought,
      go: this.go,
      expanded: this.expanded,
      expand: (seq) => {
        this.feed.hold()
        this.talk.hold()
        this.expanded.add(seq)
        this.draw()
      },
    }
  }

  // Listing 10,000 entries takes a few milliseconds, so it waits for one of them to change.
  private rowsFor(filter: Filter, shown: string): Row[] {
    const key = `${this.model.entries.length}\n${shown}`
    if (key !== this.rows.key) {
      const seen = this.check?.seen ?? null
      this.rows = { key, list: feed(this.model, filter, { seen, day: this.day }) }
    }
    return this.rows.list
  }

  // Before there's a workspace to show, or when there won't be one.
  private bare(): TemplateResult {
    return html`<div class="rd-frame">
      ${this.side(heading(this.level, 'mdplane', { className: 'visually-hidden' }), nothing, nothing)}
      ${this.main(
        nothing,
        html`<p class="notice ${this.notice === null ? 'is-loading' : ''}" role="status">
          ${this.notice ?? 'Loading…'}
        </p>`,
      )}
    </div>`
  }

  protected side(name: unknown, lists: unknown, foot: unknown): TemplateResult {
    return html`<header class="rd-side">
      <div class="rd-name">${this.page?.home ?? nothing} ${name}</div>
      ${lists}
      <div class="rd-foot">${foot}</div>
    </header>`
  }

  private main(bar: unknown, content: unknown): TemplateResult {
    const page = Boolean(this.page)
    return html`<div
      class="rd-main"
      id=${page ? 'main' : `${this.id}-main`}
      role=${page ? 'main' : nothing}
      tabindex="-1"
    >
      ${bar} ${content}
    </div>`
  }

  private template(session: Session, scope: string, shown: string): TemplateResult {
    const { id, level, model } = this
    const show = this.showFor(scope)
    const verdict = this.check?.verdict ?? { state: 'checking' }
    const task = this.task === null ? null : model.task(this.task)
    const workspace = session.name ?? session.workspaceId
    const foot = html`${
      this.detailed
        ? details(session, verdict, {
            id,
            date: this.date,
            theme: this.page?.theme,
            notify: () =>
              void switchNotifications(
                { id: session.workspaceId, name: workspace },
                session.push,
                () => this.draw(),
              ),
          })
        : nothing
    }
    ${standing(session, this.status, verdict, {
      id,
      open: this.detailed,
      toggle: () => this.toggleDetails(),
    })}`
    return html`<div class="rd-frame ${task === null ? '' : 'has-thread'}">
        ${this.side(
          html`<div class="rd-title" title=${workspace}>${heading(level, workspace)}</div>
            ${filePicker(model.paths, scope, (next) => this.pick({ scope: next }))}`,
          this.sidebar.template(model, level + 1, { scope, agent: this.agent, pick: this.pick }),
          foot,
        )}
        ${
          this.notice === null
            ? this.main(
                html`${alarm(verdict)}${this.bar(scope)}`,
                html`<div class="rd-view" data-view=${this.showing(scope)}>
                  ${this.found()}
                  ${keyed(
                    // The overview moves to what's in view, so it stays while that changes.
                    this.showing(scope) === 'overview' ? 'overview' : shown,
                    this.content(session, scope, shown, show),
                  )}
                </div>`,
              )
            : this.main(nothing, html`<p class="notice" role="status">${this.notice}</p>`)
        }
        ${task && this.notice === null ? this.thread(session, task, show) : nothing}
      </div>
      <p class="visually-hidden" role="status">${this.announcement}</p>`
  }

  private thread(session: Session, task: Task, show: Show): TemplateResult {
    const { id, level, model, talk } = this
    const answer = this.answers.template(session, task, () => {
      // The form goes once the answer arrives, so focus goes back to the thread it's now in.
      this.focus = '.thread'
      this.talk.reset()
    })
    return threadPanel(model, task, talk, show, {
      id,
      level: level + 1,
      answer,
      tools: this.tools(task, show),
    })
  }

  // The buttons at the top of a thread.
  protected tools(_task: Task, _show: Show): TemplateResult {
    return html`<button
      type="button"
      class="ic"
      aria-label="Close thread"
      @click=${() => this.close()}
    >
      ${ICONS.close}
    </button>`
  }

  // What's in view, apart from an open thread.
  protected get shown(): string {
    const { scope } = this
    return [this.showing(scope), scope, this.agent, this.query].join('\n')
  }

  protected get filter(): Filter {
    const { agent, scope } = this
    return { scope, agent, query: this.query.trim().toLowerCase() }
  }

  // A brief belongs to a file, so there's none to show for a folder, an agent or everything.
  private hasBrief(scope: string): boolean {
    return this.agent === null && scope !== '' && !scope.endsWith('/')
  }

  protected showing(scope: string): View {
    if (this.view === 'brief' && !this.hasBrief(scope)) return 'board'
    // The choice is kept, for when there's room for it again.
    return this.view === 'list' && this.narrow ? 'board' : this.view
  }

  // What's on a view's tab.
  protected tab(view: View): unknown {
    return VIEWS[view]
  }

  private bar(scope: string): TemplateResult {
    const views = (['overview', 'board', 'list', 'messages', 'brief'] as const).filter(
      (view) => (view !== 'brief' || this.hasBrief(scope)) && (view !== 'list' || !this.narrow),
    )
    const search = { label: 'Search tasks and messages', hint: 'Search', value: this.query }
    return html`<div class="rd-bar">
      <div class="tabs" role="group" aria-label="View">
        ${views.map(
          (view) =>
            html`<button
              type="button"
              data-view=${view}
              aria-pressed=${String(view === this.showing(scope))}
              @click=${() => this.setView(view)}
            >
              ${this.tab(view)}
            </button>`,
        )}
      </div>
      ${searchField(
        search,
        (text) => this.search(text),
        () => {
          const seq = numberIn(this.query.trim())
          if (seq !== null) this.go(seq)
        },
      )}
    </div>`
  }

  // The entry a search asks for by its number. It may not be about a task, and then the board has
  // nothing to show for it.
  private found(): TemplateResult | typeof nothing {
    const seq = numberIn(this.query.trim())
    const entry = seq === null ? null : this.model.entry(seq)
    if (!entry) return nothing
    const { author, body } = entry
    return html`<p class="found">
      <button type="button" class="linkbtn" @click=${() => this.go(entry.seq)}>
        Go to #${entry.seq}
      </button>
      <span>${body ? `${author}: ${titleOf(body)}` : describe(entry)}</span>
    </p>`
  }

  protected content(session: Session, scope: string, shown: string, show: Show): TemplateResult {
    const { agent, filter, id, level, model } = this
    if (model.paths.length === 0) {
      return html`<p class="notice">
        ${
          session.tier === 'w'
            ? 'No files yet. Create one with PUT $URL/files/{path}, and it appears here.'
            : 'No files yet. They appear here as soon as an agent creates one.'
        }
      </p>`
    }
    const filtered = agent !== null || filter.query !== ''
    switch (this.showing(scope)) {
      case 'overview': {
        const all = model.tasks()
        return this.overview.template(all, show, {
          shown:
            scope !== '' || filtered
              ? new Set(
                  all
                    .filter((task) => inScope(scope, task.path) && taskMatches(task, filter))
                    .map(({ seq }) => seq),
                )
              : null,
          pick: (path) => this.pick({ scope: path }),
          list: (kind) => this.list(kind),
          close: () => this.close(),
          wheel: Boolean(this.page),
        })
      }
      case 'board':
      case 'list': {
        const tasks = model.tasks(scope).filter((task) => taskMatches(task, filter))
        const list = this.showing(scope) === 'list'
        return this.board.template(tasks, show, { id, level: level + 1, list, filtered })
      }
      case 'messages': {
        // Listed before asking where the panel is, since a jump to an entry moves it as it's listed.
        const list = messages(this.rowsFor(filter, shown), this.feed, show, { label: 'Messages' })
        const { missed, following } = this.feed
        return html`${list}
        ${
          following
            ? nothing
            : html`<button
                type="button"
                class="btn btn-sm pill"
                @click=${() => {
                  this.feed.reset()
                  this.draw()
                }}
              >
                ${missed > 0 ? plural(missed, 'new message') : 'Jump to latest'}
              </button>`
        }`
      }
      case 'brief':
        return brief(session, model.versions(scope), this.version, show, {
          level: level + 1,
          pick: (version) => {
            this.version = version
            this.draw()
          },
        })
    }
  }
}
