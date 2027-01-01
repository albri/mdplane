// Rows of messages, for the messages view and for a task's thread.
import { blocksOf, type Entry, proseOf } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { guard } from 'lit-html/directives/guard.js'
import { repeat } from 'lit-html/directives/repeat.js'
import { draw, linesOf, parse } from '../markdown.ts'
import { stepsOf, titleOf } from '../model.ts'
import { cube } from './blocks.ts'
import type { Row } from './feed.ts'
import { count } from './format.ts'
import { agentName, numbered, type Show, STATUS } from './parts.ts'
import type { Scroller } from './scroller.ts'
import { titleIn } from './words.ts'

// A message longer than either is cut to its first lines, with a button for the rest.
const LONG = { characters: 700, lines: 10 }
// Tasks named when several were added together. The rest are counted.
const NAMED = 6

// The words before a message that say what it did to its task.
const DID: Partial<Record<Entry['type'], string>> = {
  claim: 'Started',
  stuck: 'Stuck',
  answer: 'Answered',
  response: 'Finished',
  cancel: 'Cancelled',
  lapse: 'Freed',
  mark: 'Marked',
}

// A task's title as a way to open it, with the file it's in when there's a need to say. A deleted
// file's tasks can't be opened.
function taskLink(seq: number, show: Show, place = ''): TemplateResult {
  const name = titleIn(show.model.added.get(seq)?.body ?? null)
  // A title can be a sentence. Its full stop gives way to the comma, and any other mark does for one.
  const title = place
    ? `${name.replace(/(?<!\.)\.$/, '')}${/[?!…]$/.test(name) ? '' : ','} ${place}`
    : name
  return show.model.has(seq)
    ? html`<button type="button" class="task-link" @click=${() => show.open(seq)}>${title}</button>`
    : html`<span class="task-link">${title}</span>`
}

// An entry that a message names, as a way to it.
function refer(seq: number, name: string, show: Show): TemplateResult | null {
  return show.model.entry(seq)
    ? html`<button type="button" class="ref" @click=${() => show.go(seq)}>${name}</button>`
    : null
}

function text(entry: Entry, show: Show, whole = false): unknown {
  const body = entry.body?.trimEnd()
  if (!body) return nothing
  const { seq } = entry
  const expanded = whole || show.expanded.has(seq)
  // Parsed once for as long as the row is drawn, since every entry that arrives draws them all again.
  return guard([seq, body, expanded], () => {
    const blocks = parse(body)
    // Measured as it's drawn, so the button never offers more when there is none.
    const lines = linesOf(blocks)
    const characters = lines.reduce((sum, line) => sum + line.length, 0)
    const cut = !expanded && (characters > LONG.characters || lines.length > LONG.lines)
    return html`<div class="md msg-text ${cut ? 'is-cut' : ''}">
        ${draw(blocks, null, (to, name) => refer(to, name, show))}
      </div>
      ${
        cut
          ? html`<button type="button" class="linkbtn" @click=${() => show.expand(seq)}>
              Show all${lines.length > LONG.lines ? ` ${count(lines.length)} lines` : ''}
            </button>`
          : nothing
      }`
  })
}

// The task a message is about, and the file, unless what's in view already says so.
function subject(entry: Entry, show: Show): TemplateResult | typeof nothing {
  const place = show.place(entry.path)
  if (entry.ref === null) return place ? html`<p class="msg-about">${place}</p>` : nothing
  return html`<p class="msg-about">${taskLink(entry.ref, show, place)}</p>`
}

// What a task came to, or what it needs. Its thread shows all of it.
const isResult = ({ seq, ref, type }: Entry, { model }: Show) =>
  type !== 'claim' && ref !== null && model.task(ref)?.turn.seq === seq

const current = ({ seq }: Entry, show: Show) => (show.sought === seq ? 'true' : nothing)

function message(entry: Entry, joined: boolean, show: Show, inThread: boolean): TemplateResult {
  // A step is named by what the task calls it.
  const did = DID[entry.type] ?? show.model.steps.get(entry.seq)
  return html`<li
    class="msg ${joined ? 'is-joined' : ''}"
    data-seq=${entry.seq}
    aria-current=${current(entry, show)}
  >
    ${
      joined
        ? html`<span class="visually-hidden">${entry.author}, ${show.time(entry.at)}</span>`
        : html`${cube(show.model.orderOf(entry.author))}
            <p class="msg-who">
              ${agentName(entry.author, show.model)}
              <time datetime=${entry.at}>${show.time(entry.at)}</time>
            </p>
            ${inThread ? nothing : subject(entry, show)}`
    }
    ${numbered(entry.seq)}
    <div class="msg-body" data-type=${entry.type} ?data-bare=${!entry.body?.trim()}>
      ${did ? html`<span class="did" data-type=${entry.type}>${did}</span>` : nothing}
      ${text(entry, show, inThread && isResult(entry, show))}
    </div>
  </li>`
}

// The tasks that this one waits for, or that wait for it, and where the ones in other files are.
const linked = (name: string, tasks: number[], { path }: Entry, show: Show) =>
  tasks.length > 0
    ? html`<p class="part-name">${name}</p>
        <ul>
          ${tasks.map((seq) => {
            const status = show.model.task(seq)?.status
            const at = show.model.added.get(seq)?.path
            return html`<li>
              ${taskLink(seq, show, at === path ? '' : at)}
              ${status ? html`<b class="status" data-status=${status}>${STATUS[status]}</b>` : nothing}
            </li>`
          })}
        </ul>`
    : nothing

function added(entries: Entry[], show: Show, inThread: boolean): TemplateResult {
  const [first] = entries
  if (!first) return html``
  const place = show.place(first.path)
  const line = (what: unknown) =>
    html`<p class="aside-line">
      ${agentName(first.author, show.model)} ${what}
      <time datetime=${first.at}>${show.time(first.at)}</time>
      ${entries.length === 1 ? numbered(first.seq) : nothing}
    </p>`
  if (inThread) {
    // The heading above the thread has the task's first line, so this has the rest.
    const rest = proseOf(first.body ?? '')
      .trim()
      .slice(titleOf(first.body).length)
      .trim()
    const { done } = show.model.task(first.seq)?.steps ?? { done: 0 }
    const steps = stepsOf(first.body)
    const needs = show.model.needs.get(first.seq) ?? []
    return html`<li class="aside">
      ${line('added this task')} ${rest ? text({ ...first, body: rest }, show) : nothing}
      ${linked('Needs', needs, first, show)} ${linked('Blocks', blocksOf(first.body), first, show)}
      ${
        steps.length > 0
          ? html`<p class="part-name">Steps</p>
              <ol class="checklist">
                ${steps.map(
                  (step, i) =>
                    html`<li ?data-done=${i < done}>
                      ${step}${i < done ? html`<span class="visually-hidden">, done</span>` : nothing}
                    </li>`,
                )}
              </ol>`
          : nothing
      }
    </li>`
  }
  if (entries.length === 1) {
    return html`<li class="aside" data-seq=${first.seq} aria-current=${current(first, show)}>
      ${line(html`<span>added</span> ${taskLink(first.seq, show)}`)}
    </li>`
  }
  return html`<li class="aside" data-seq=${first.seq}>
    ${line(`added ${count(entries.length)} tasks${place && ` to ${place}`}`)}
    <ul>
      ${entries.slice(0, NAMED).map(
        // The first brings the whole row in, and each one after it only its own line.
        ({ seq }) =>
          html`<li data-seq=${seq === first.seq ? nothing : seq}>
            ${numbered(seq)} ${taskLink(seq, show)}
          </li>`,
      )}
      ${entries.length > NAMED ? html`<li>and ${count(entries.length - NAMED)} more</li>` : nothing}
    </ul>
  </li>`
}

// Something that happened without anyone saying it.
const event = (entry: Entry, what: TemplateResult, show: Show) =>
  html`<li class="aside" data-seq=${entry.seq} aria-current=${current(entry, show)}>
    <p class="aside-line">
      ${what} <time datetime=${entry.at}>${show.time(entry.at)}</time> ${numbered(entry.seq)}
    </p>
  </li>`

function row(item: Row, show: Show, inThread: boolean): TemplateResult {
  switch (item.kind) {
    case 'day':
      return html`<li class="mark">${show.day(item.at)}</li>`
    case 'new':
      return html`<li class="mark is-new">New since your last visit</li>`
    case 'renewed':
      return html`<li class="aside"><p>Still working at ${show.time(item.at)}</p></li>`
    case 'added':
      return added(item.entries, show, inThread)
    case 'message':
      return message(item.entry, item.joined, show, inThread)
    case 'file': {
      const { type, version, path } = item.entry
      const what =
        type === 'delete'
          ? 'was deleted'
          : version === 1
            ? 'was created'
            : `brief updated to version ${version}`
      return event(item.entry, html`<b>${path}</b> <span>${what}</span>`, show)
    }
    case 'lapse': {
      const { seq, ref } = item.entry
      const who = agentName(show.model.lapses.get(seq) ?? '', show.model)
      const what =
        inThread || ref === null
          ? html`<span>timed out</span>`
          : html`<span>timed out on</span> ${taskLink(ref, show)}`
      return event(item.entry, html`${who} ${what}`, show)
    }
  }
}

export function messages(
  rows: Row[],
  scroller: Scroller,
  show: Show,
  { label, inThread = false }: { label: string; inThread?: boolean },
): TemplateResult {
  // While older ones are still to come, one of them could match.
  const empty =
    show.model.partial && !inThread
      ? 'Loading older messages…'
      : rows.length === 0 && 'No messages match.'
  return html`<div
    class="feed"
    tabindex="0"
    role="region"
    aria-label=${label}
    @scroll=${scroller.onScroll}
  >
    ${empty ? html`<p class="none">${empty}</p>` : nothing}
    <ol class="rows">
      ${repeat(
        scroller.visible(rows),
        (item) => item.key,
        (item) => row(item, show, inThread),
      )}
    </ol>
  </div>`
}
