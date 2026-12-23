// The board: every task in one of three columns, each with its own scroll. A phone stacks them in
// one.
import { html, nothing, type TemplateResult } from 'lit-html'
import { repeat } from 'lit-html/directives/repeat.js'
import { heading } from '../dom.ts'
import { lapsed, type Task, titleOf } from '../model.ts'
import { age, ago, count } from './format.ts'
import { avatar, awaited, numbered, progress, type Show, spaced, STATUS } from './parts.ts'

type Name = 'open' | 'claimed' | 'done'

const COLUMNS: ReadonlyArray<{ name: Name; title: string; empty: string }> = [
  { name: 'open', title: 'Open', empty: 'Nothing waiting.' },
  { name: 'claimed', title: 'In progress', empty: 'Nobody is working right now.' },
  { name: 'done', title: 'Done', empty: 'Nothing finished yet.' },
]

// Cards a column draws at first, and again each time its scroll nears the last one.
const PAGE = 30
const NEAR = 600

const byTurn = (a: Task, b: Task) => a.turn.seq - b.turn.seq

const COLUMN: Record<Task['status'], Name> = {
  open: 'open',
  waiting: 'open',
  claimed: 'claimed',
  stuck: 'claimed',
  done: 'done',
  cancelled: 'done',
}

const isStuck = (task: Task) => task.status === 'stuck'
const openOrder = (task: Task) => (lapsed(task) ? 0 : task.status === 'open' ? 1 : 2)

// Open tasks someone gave up on come first, then the oldest, then any that can't start yet. A stuck task stays with the work in
// progress, above the rest. That is oldest first too, so a card keeps its place while it's worked
// on. The newest result is at the top.
export function columnsOf(tasks: Task[]): Record<Name, Task[]> {
  const columns: Record<Name, Task[]> = { open: [], claimed: [], done: [] }
  for (const task of tasks) columns[COLUMN[task.status]].push(task)
  columns.open.sort((a, b) => openOrder(a) - openOrder(b) || a.seq - b.seq)
  columns.claimed.sort((a, b) => Number(isStuck(b)) - Number(isStuck(a)) || byTurn(a, b))
  columns.done.sort((a, b) => byTurn(b, a))
  return columns
}

const who = (name: string, when: string, show: Show) =>
  html`<span class="card-who"
    >${avatar(name, show.model.orderOf(name), true)}<b>${name}</b
    ><span class="when">${spaced(when)}</span></span
  >`

function card(task: Task, show: Show): TemplateResult {
  const { status, turn, latest } = task
  const about = [show.place(task.path)]
  let news: TemplateResult | typeof nothing = nothing
  if (status === 'claimed') {
    news = html`${who(turn.author, age(latest.at, show.now), show)}
      <span class="card-say">${latest.body || 'No update yet.'}</span>`
  } else if (status === 'stuck') {
    news = html`${who(turn.author, age(turn.at, show.now), show)}
      <span class="card-say"
        ><b class="status" data-status="stuck">${STATUS.stuck}</b> ${turn.body}</span
      >`
  } else if (status === 'done') {
    news = who(turn.author, age(turn.at, show.now), show)
  } else if (status === 'cancelled') {
    about.unshift(`Cancelled ${ago(turn.at, show.now)}`)
  } else {
    if (status === 'waiting') {
      news = html`<span class="card-say">Waits for ${awaited(task, show.model)}</span>`
    } else if (lapsed(task)) {
      news = html`<span class="card-quiet"
        >${turn.author} went quiet, so it's free to take again.</span
      >`
    }
    about.push(`added ${ago(task.createdAt, show.now)}`)
  }
  const meta = about.filter(Boolean).join(', ')
  return html`<li>
    <button
      type="button"
      class="card"
      data-task=${task.seq}
      data-status=${status}
      aria-current=${show.current === task.seq ? 'true' : nothing}
      @click=${() => show.open(task.seq)}
    >
      <span class="card-top"
        ><span class="card-title">${titleOf(task.body)}</span>${numbered(task.seq)}</span
      >
      ${news} ${progress(task)} ${meta ? html`<span class="card-meta">${meta}</span>` : nothing}
    </button>
  </li>`
}

export class Board {
  private drawn: Record<Name, number> = { open: PAGE, claimed: PAGE, done: PAGE }
  private readonly draw: () => void

  constructor(draw: () => void) {
    this.draw = draw
  }

  // Starts each column at its top again, as when what the board lists has changed.
  reset(): void {
    this.drawn = { open: PAGE, claimed: PAGE, done: PAGE }
  }

  template(tasks: Task[], show: Show, id: string, level: number): TemplateResult {
    const columns = columnsOf(tasks)
    return html`<div class="board">
      ${COLUMNS.map(({ name, title, empty }) => {
        const all = columns[name]
        return html`<section class="col" data-column=${name} aria-labelledby=${`${id}-${name}`}>
          <div class="col-head">
            ${heading(level, title, { id: `${id}-${name}` })}
            <span>${count(all.length)}</span>
          </div>
          <ol class="cards" @scroll=${(event: Event) => this.onScroll(event, name, all.length)}>
            ${repeat(
              all.slice(0, this.drawn[name]),
              (task) => task.seq,
              (task) => card(task, show),
            )}
            ${all.length === 0 ? html`<li class="none">${empty}</li>` : nothing}
            ${
              all.length > this.drawn[name]
                ? html`<li class="more-cards">
                    <button type="button" class="linkbtn" @click=${() => this.more(name)}>
                      Show more
                    </button>
                  </li>`
                : nothing
            }
          </ol>
        </section>`
      })}
    </div>`
  }

  private onScroll(event: Event, name: Name, total: number): void {
    const box = event.currentTarget
    if (!(box instanceof HTMLElement) || this.drawn[name] >= total) return
    if (box.scrollHeight - box.scrollTop - box.clientHeight > NEAR) return
    this.more(name)
  }

  private more(name: Name): void {
    this.drawn[name] += PAGE
    this.draw()
  }
}
