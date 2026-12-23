// Pieces the reader's views share.
import { isUnfinished, type TaskView } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { classMap } from 'lit-html/directives/class-map.js'
import { type Model, stepsOf, type Task } from '../model.ts'

// What a view needs to know to draw itself, and what it can ask the reader to do.
export type Show = {
  model: Model
  now: number
  time: (at: string | number) => string
  day: (at: string) => string
  // A path as this view names it, or nothing when everything in view is in one file.
  place: (path: string) => string
  // Whether a task has moved on since someone last looked.
  isNew: (task: Task) => boolean
  // The task whose thread is open.
  current: number | null
  open: (task: number) => void
  // The entry someone asked to see, by its number.
  sought: number | null
  go: (seq: number) => void
  // Long messages shown in full.
  expanded: ReadonlySet<number>
  expand: (seq: number) => void
}

export const STATUS: Record<TaskView['status'], string> = {
  open: 'Open',
  waiting: 'Waiting',
  claimed: 'In progress',
  stuck: 'Stuck',
  done: 'Done',
  cancelled: 'Cancelled',
}

const icon = (path: string) =>
  html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path
      d=${path}
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>`

export const ICONS = {
  close: icon('M4 4l8 8M12 4l-8 8'),
  fold: icon('M6 4l4 4-4 4'),
  down: icon('M4 6l4 4 4-4'),
  out: icon('M6 4h6v6M12 4l-8 8'),
  search: icon('M7 2.5a4.5 4.5 0 1 1 0 9a4.5 4.5 0 0 1 0-9zM10.4 10.4L14 14'),
}

// Colours there are for agents, in the styles. They're handed out in the order agents arrive, so
// the first few never share one.
export const COLOURS = 6

// The first letters of an agent's tool and of its machine, since most of the agents on a job are the
// same tool on different machines.
export const initials = (name: string) => {
  const [tool = '', machine] = name.split('@')
  return machine ? tool.charAt(0) + machine.charAt(0) : tool.slice(0, 2)
}

// An agent's name where there's little room, with all of it for whoever points at it.
export const agentName = (name: string, model: Model): TemplateResult =>
  html`<b title=${name}>${model.shortName(name)}</b>`

// An agent's initials in its colour. Its name is always beside it, so this is only for the eye.
export const avatar = (name: string, order: number, small = false): TemplateResult =>
  html`<span
    class=${classMap({ av: true, 'is-small': small })}
    data-colour=${order % COLOURS}
    aria-hidden="true"
    >${initials(name)}</span
  >`

// The number an agent calls an entry by, so a person who's told one can find it.
export const numbered = (seq: number): TemplateResult =>
  html`<span class="seq">${spaced(`#${seq}`)}</span>`

// With more steps than this, a count says it better than squares do.
const SQUARES = 8

// How far through its steps a task is, and the one it's on.
export function progress(task: Task): TemplateResult | typeof nothing {
  const { done, total } = task.steps
  if (total === 0 || !isUnfinished(task)) return nothing
  const untouched = done === 0 && task.turn.type === 'task'
  const squares = Array.from({ length: total }, (_, i) => html`<i ?data-done=${i < done}></i>`)
  const drawn = total <= SQUARES
  return html`<span class="progress">
    ${drawn ? html`<span class="squares" aria-hidden="true">${squares}</span>` : nothing}
    ${
      untouched
        ? `${total} step${total === 1 ? '' : 's'}`
        : html`<span class=${drawn ? 'visually-hidden' : 'n'}
              >${done} of ${total} steps done,
            </span>
            <span class="next">${stepsOf(task.body)[done] ?? 'Every step done'}</span>`
    }
  </span>`
}

const LIST = new Intl.ListFormat('en-GB')

// The tasks that one is waiting for, by the numbers their cards show.
export const awaited = ({ waitingFor }: Task): string => LIST.format(waitingFor.map((n) => `#${n}`))

// A menu that reads as text, with its own arrow, since browsers each draw theirs differently.
export const menu = (select: TemplateResult, className = ''): TemplateResult =>
  html`<span class=${`menu ${className}`}>${select}${ICONS.down}</span>`

export const searchField = (
  { label, hint, value }: { label: string; hint: string; value: string },
  search: (text: string) => void,
  enter: () => void = () => {},
): TemplateResult =>
  html`<label class="search">
    ${ICONS.search}
    <input
      type="search"
      placeholder=${hint}
      aria-label=${label}
      .value=${value}
      @input=${(event: Event) => {
        if (event.target instanceof HTMLInputElement) search(event.target.value)
      }}
      @keydown=${({ key }: KeyboardEvent) => {
        if (key === 'Enter') enter()
      }}
    />
  </label>`

// Text that follows an element, with the space before it as part of the text. Chromium leaves a
// lone space out of an accessible name when lit-html's marker comes next, so the words either side
// of it would run together for a screen reader.
export const spaced = (text: string) => ` ${text}`
