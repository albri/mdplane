// The board: every task in one of three columns, each with its own scroll. What needs an answer is at
// the top of the middle one, over what's in progress, and scrolls apart from it. A phone stacks them
// in one.
import { inOrder, isPutOff, ranOut } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { repeat } from 'lit-html/directives/repeat.js'
import { heading } from '../dom.ts'
import { answered, askedIn, lapsed, needsAnswer, type Task, titleOf } from '../model.ts'
import { cube, stack } from './blocks.ts'
import { age, count } from './format.ts'
import {
  agentName,
  awaited,
  ICONS,
  listOf,
  numbered,
  progress,
  type Show,
  spaced,
  tags,
} from './parts.ts'
import { stackOf } from './stack.ts'
import { gist, headline, linkIn, plain } from './words.ts'

type Name = 'open' | 'claimed' | 'done'

// Cards a column draws at first, and again each time its scroll nears the last one.
const PAGE = 30
const NEAR = 600

// A claim that isn't renewed runs out in minutes, so an agent that has said nothing for this long is
// either on something slow or has stopped getting anywhere.
const QUIET = 30 * 60_000
export const isQuiet = ({ status, latest }: Pick<Task, 'status' | 'latest'>, now: number) =>
  status === 'claimed' && now - Date.parse(latest.at) >= QUIET

const byTurn = (a: Task, b: Task) => a.turn.seq - b.turn.seq

const COLUMN: Record<Task['status'], Name> = {
  open: 'open',
  waiting: 'open',
  claimed: 'claimed',
  stuck: 'claimed',
  done: 'done',
  cancelled: 'done',
}

// The parts of the open column: what's free to take, what can't start yet and what's for later.
const PARTS = ['', 'Waiting for other tasks', 'For later']
const partOf = (task: Task) => (isPutOff(task) ? 2 : task.status === 'waiting' ? 1 : 0)

// Each part of what's open has the order that agents read tasks in, so what's next is at the top. What
// was taken up last leads what's in progress, and not what was heard of last, so a card keeps its place
// while it's worked on. Tasks that need an answer come before all the others, whoever has waited
// longest first. The newest result is at the top.
export function columnsOf(tasks: Task[]): Record<Name, Task[]> & { asks: Task[] } {
  const columns: Record<Name, Task[]> & { asks: Task[] } = {
    asks: [],
    open: [],
    claimed: [],
    done: [],
  }
  for (const task of tasks) columns[needsAnswer(task) ? 'asks' : COLUMN[task.status]].push(task)
  columns.asks.sort(byTurn)
  columns.open.sort((a, b) => partOf(a) - partOf(b) || inOrder(a, b))
  columns.claimed.sort((a, b) => byTurn(b, a))
  columns.done.sort((a, b) => byTurn(b, a))
  return columns
}

const who = (name: string, show: Show) =>
  html`${cube(show.model.orderOf(name), { small: true })}${agentName(name, show.model)}`

// Which file a task is in, when what's in view has more than one.
const where = (task: Task, show: Show) => {
  const place = show.place(task.path)
  return place ? html`<span class="card-place">${place}</span>` : nothing
}

// The last line of a card: whose it is or what it waits for, then its number and how long ago.
const foot = (task: Task, by: unknown, at: string | null, show: Show) =>
  html`${where(task, show)}<span class="card-foot"
      ><span class="card-by">${by}</span>${numbered(task.seq)}${
        at
          ? html`<span class=${isQuiet(task, show.now) ? 'when is-quiet' : 'when'}
              >${isQuiet(task, show.now) ? 'quiet' : ''}${spaced(age(at, show.now))}</span
            >`
          : nothing
      }</span
    >`

const say = (text: string) => (text ? html`<span class="card-say">${text}</span>` : nothing)

function about(task: Task, show: Show): TemplateResult {
  const { status, turn, latest } = task
  switch (status) {
    case 'claimed': {
      const { author, body, type } = latest
      const text = gist(body)
      const other = author !== turn.author && type !== 'task'
      const shared = show.model.overlaps(task)
      return html`${
        other && text
          ? html`<span class="card-say"><b>${show.model.shortName(author)}:</b> ${text}</span>`
          : say(text)
      }
      ${
        shared.length > 0
          ? html`<span class="card-quiet">May change the same files as ${listOf(shared)}</span>`
          : nothing
      }
      ${progress(task)} ${foot(task, agentName(turn.author, show.model), latest.at, show)}`
    }
    case 'done':
      return html`${say(gist(turn.body))} ${foot(task, who(turn.author, show), turn.at, show)}`
    case 'cancelled':
      return html`${say(gist(turn.body))} ${foot(task, 'Cancelled', turn.at, show)}`
    case 'waiting':
      return foot(task, `After ${awaited(task)}`, null, show)
    default: {
      const quiet = ranOut(turn)
        ? html`<span class="card-quiet"
            >${show.model.shortName(show.model.lapses.get(turn.seq) ?? '')} went quiet, so it's free
            to take again</span
          >`
        : answered(task) || lapsed(task)
          ? html`<span class="card-say"
              ><b>${show.model.shortName(turn.author)}:</b> ${gist(turn.body)}</span
            >`
          : nothing
      const by = show.model.broughtBy(task)
      return html`${quiet} ${by ? progress(task) : nothing}
      ${foot(task, by ? html`<span>Added by ${agentName(by, show.model)}</span>` : progress(task), null, show)}`
    }
  }
}

const fresh = (task: Task, show: Show) =>
  show.isNew(task)
    ? html`<b class="fresh">New<span class="visually-hidden"> since you last looked: </span></b>`
    : nothing

function button(
  task: Task,
  show: Show,
  content: TemplateResult,
  beside: TemplateResult | typeof nothing = nothing,
): TemplateResult {
  return html`<li>
    <button
      type="button"
      class=${needsAnswer(task) ? 'card is-asking' : 'card'}
      data-task=${task.seq}
      data-status=${task.status}
      aria-current=${show.current === task.seq ? 'true' : nothing}
      @click=${() => show.open(task.seq)}
    >
      ${stack(
        stackOf(task, show.model),
        // Whoever is working on it stands on it.
        task.holder === null ? null : show.model.orderOf(task.holder),
      )}
      ${content}
    </button>
    ${beside}
  </li>`
}

const card = (task: Task, show: Show) =>
  button(
    task,
    show,
    html`<span class="card-title">${fresh(task, show)}${headline(titleOf(task.body))}</span>
      ${tags(task)} ${about(task, show)}`,
  )

// A question follows "For Alex:", so it can start in lower case. A first word with anything but letters
// is a name in code, which keeps its own.
const sentence = (text: string) => text.replace(/^[a-z](?=[a-z]*\s)/, (c) => c.toUpperCase())

// What someone needs, in place of the title, since that's what there is to act on.
function ask(task: Task, show: Show): TemplateResult {
  const { asked, question } = askedIn(task)
  const stuck = task.status === 'stuck'
  const title = headline(titleOf(task.body))
  const name = html`<b>${show.model.shortName(asked.author)}</b>`
  const link = linkIn(asked.body)
  return button(
    task,
    show,
    html`<span class="card-title"
        >${fresh(task, show)}${question ? headline(sentence(question.what)) : gist(asked.body) || title}</span
      >
      <span class="card-asks"
        >${cube(show.model.orderOf(asked.author), { small: true })}<span
          >${
            question
              ? html`${name} asks ${plain(question.who)}${stuck ? ` about “${title}”` : ''}`
              : html`${name} is stuck on “${title}”`
          }</span
        ></span
      >${tags(task)}<span class="card-foot"
        ><span class="card-by">${where(task, show)}</span>${numbered(task.seq)}<span class="when"
          >${spaced(age(asked.at, show.now))}</span
        ></span
      >`,
    // What it's about is often a pull request, so that's one click away.
    link
      ? html`<a class="ask-link" href=${link.href} target="_blank" rel="noopener noreferrer"
          ><span>${link.name}</span>${ICONS.out}</a
        >`
      : nothing,
  )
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

  template(
    tasks: Task[],
    show: Show,
    { id, level, filtered }: { id: string; level: number; filtered: boolean },
  ): TemplateResult {
    const columns = columnsOf(tasks)
    const { asks } = columns
    const head = (name: string, title: string, n: number) =>
      html`<div class="col-head">
        ${heading(level, title, { id: `${id}-${name}` })} <span>${count(n)}</span>
      </div>`
    const column = (name: Name, title: string, words: string) => {
      const all = columns[name]
      const parts = all.map(partOf)
      return html`<section class="col" data-column=${name} aria-labelledby=${`${id}-${name}`}>
        ${head(name, title, all.length)}
        <ol class="cards" @scroll=${(event: Event) => this.onScroll(event, name, all.length)}>
          ${repeat(
            all.slice(0, this.drawn[name]),
            (task) => task.seq,
            (task, i) => {
              const part = partOf(task)
              // Its name stands where a part begins.
              return html`${
                part === (parts[i - 1] ?? 0)
                  ? nothing
                  : html`<li class="cards-part">
                      ${PARTS[part]} ${count(parts.filter((one) => one === part).length)}
                    </li>`
              }${card(task, show)}`
            },
          )}
          ${
            all.length === 0
              ? html`<li class="none">
                  ${filtered ? show.none('match', 'None match.') : show.none(name, words)}
                </li>`
              : nothing
          }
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
    }
    return html`<div class="board">
      ${column('open', 'Open', 'Nothing left to start.')}
      <div class="working">
        ${
          asks.length > 0
            ? html`<section class="col" data-column="asks" aria-labelledby=${`${id}-asks`}>
                ${head('asks', 'Needs an answer', asks.length)}
                <ol class="cards">
                  ${repeat(
                    asks,
                    (task) => task.seq,
                    (task) => ask(task, show),
                  )}
                </ol>
              </section>`
            : nothing
        }
        ${column('claimed', 'In progress', 'Nobody is working right now.')}
      </div>
      ${column('done', 'Done', 'Nothing finished yet.')}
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
