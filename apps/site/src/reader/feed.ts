// What the messages view and a task's thread list: the log's entries as rows, with renewals left
// out or folded together, and runs from one author joined.
import type { Entry } from '@mdplane/contract/core'
import { inScope, type Model, type Task } from '../model.ts'

export type Row = { key: string } & (
  | { kind: 'day'; at: string }
  // Everything after it arrived since this browser last had the workspace open.
  | { kind: 'new' }
  // Tasks one author added to one file, one after another.
  | { kind: 'added'; entries: Entry[] }
  // A new version of a file's brief, or its deletion.
  | { kind: 'file'; entry: Entry }
  // A claim that ran out.
  | { kind: 'lapse'; entry: Entry }
  // Joined to the message above it when the same author carries on.
  | { kind: 'message'; entry: Entry; joined: boolean }
  // Claims that only kept the lease, with the time of the last one.
  | { kind: 'renewed'; at: string }
)

export type Filter = { scope: string; agent: string | null; query: string }

const JOIN_WITHIN = 5 * 60_000

const says = (text: string | null | undefined, query: string) =>
  text?.toLowerCase().includes(query) ?? false

// The entry a search asks for by its number, as in "#43".
export function numberIn(query: string): number | null {
  const digits = /^#?(\d{1,9})$/.exec(query)?.[1]
  return digits === undefined ? null : Number(digits)
}

// Whether a row shows the entry with this number.
export const showsEntry = (row: Row, seq: number): boolean =>
  row.kind === 'added'
    ? row.entries.some((entry) => entry.seq === seq)
    : 'entry' in row && row.entry.seq === seq

// `query` is in lower case.
export const taskMatches = (task: Task, { agent, query }: Filter) =>
  (agent === null ||
    task.holder === agent ||
    (task.status !== 'open' && task.status !== 'waiting' && task.turn.author === agent)) &&
  (query === '' ||
    task.thread.some(
      (e) => says(e.body, query) || says(e.author, query) || e.seq === numberIn(query),
    ))

const soonAfter = (last: Entry, entry: Entry) =>
  Date.parse(entry.at) - Date.parse(last.at) < JOIN_WITHIN

// A comment within a few minutes of its author's last message about the same thing.
function carriesOn(row: Row | undefined, entry: Entry): boolean {
  return (
    row?.kind === 'message' &&
    entry.type === 'comment' &&
    row.entry.author === entry.author &&
    row.entry.path === entry.path &&
    row.entry.ref === entry.ref &&
    soonAfter(row.entry, entry)
  )
}

// A task within a few minutes of the last one its author added to the same file.
function addsTo(row: Row | undefined, entry: Entry): row is Row & { kind: 'added' } {
  const last = row?.kind === 'added' ? row.entries.at(-1) : undefined
  return last?.author === entry.author && last.path === entry.path && soonAfter(last, entry)
}

// `seen` is the last entry this browser had checked on an earlier visit, and `day` names the day
// an entry falls on where the reader is.
export function feed(
  model: Model,
  filter: Filter,
  { seen, day }: { seen: number | null; day: (at: string) => string },
): Row[] {
  const { scope, agent, query } = filter
  const number = numberIn(query)
  const rows: Row[] = []
  let minute = ''
  let date = ''
  let shown = ''
  let marked = seen === null
  for (const entry of model.entries) {
    if (model.renewals.has(entry.seq) || !inScope(scope, entry.path)) continue
    if (agent !== null && entry.author !== agent) continue
    const about = entry.ref === null ? undefined : model.added.get(entry.ref)?.body
    const found =
      entry.seq === number || [entry.body, entry.author, about].some((text) => says(text, query))
    if (query && !found) continue
    // Naming a day is slow next to the rest of this, and entries a minute apart share one.
    if (minute === '' || !entry.at.startsWith(minute)) {
      minute = entry.at.slice(0, 16)
      date = day(entry.at)
    }
    if (date !== shown) rows.push({ key: `day${entry.seq}`, kind: 'day', at: entry.at })
    shown = date
    if (!marked && entry.seq > (seen ?? 0)) {
      marked = true
      // On a first visit, or with nothing older to set it apart from, everything is new.
      if (rows.length > 1) rows.push({ key: 'new', kind: 'new' })
    }
    const last = rows.at(-1)
    const key = String(entry.seq)
    if (entry.type === 'write' || entry.type === 'delete') {
      rows.push({ key, kind: 'file', entry })
    } else if (entry.type === 'lapse') {
      rows.push({ key, kind: 'lapse', entry })
    } else if (entry.type !== 'task') {
      rows.push({ key, kind: 'message', entry, joined: carriesOn(last, entry) })
    } else if (addsTo(last, entry)) {
      last.entries.push(entry)
    } else {
      rows.push({ key, kind: 'added', entries: [entry] })
    }
  }
  return rows
}

// A task's own thread. Renewals show as one line saying when its holder last checked in.
export function thread(model: Model, task: Task): Row[] {
  const rows: Row[] = []
  for (const entry of task.thread) {
    const last = rows.at(-1)
    const key = String(entry.seq)
    if (entry.type === 'task') rows.push({ key, kind: 'added', entries: [entry] })
    else if (entry.type === 'lapse') rows.push({ key, kind: 'lapse', entry })
    else if (!model.renewals.has(entry.seq)) {
      rows.push({ key, kind: 'message', entry, joined: carriesOn(last, entry) })
    } else if (last?.kind === 'renewed') last.at = entry.at
    else rows.push({ key, kind: 'renewed', at: entry.at })
  }
  return rows
}
