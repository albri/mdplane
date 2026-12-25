// How a task's status follows from the entries that refer to it. The server uses this to accept
// or refuse appends, and the reader uses it to draw the board, so both agree on every state.
import type { Entry, TaskView } from './generated/types.gen.ts'

export const LEASE_MS = 10 * 60 * 1000

// The parts of an entry that statuses follow from.
export type TaskSource = Pick<Entry, 'seq' | 'at' | 'type' | 'author' | 'ref' | 'body'> & {
  // How many steps a task has and which tasks it needs, from a server that hasn't read all of its
  // body. These needs already include the later tasks that block it.
  steps?: number
  needs?: number[]
}

const STEP = '- [ ] '
// A task's first line is its title, whatever it starts with.
const isStep = (line: string, i: number) => i > 0 && line.startsWith(STEP)

// A task's steps, which are done one by one: the checklist in its body.
export const stepsOf = (body: string | null): string[] =>
  // Most tasks have none, and the reader asks about every task each time one changes.
  body?.includes(`\n${STEP}`)
    ? body
        .split('\n')
        .filter(isStep)
        .map((line) => line.slice(STEP.length).trim())
    : []

// What a task's body says besides its steps and the tasks it needs or blocks.
export const proseOf = (body: string): string =>
  body
    .split('\n')
    .filter((line, i) => i === 0 || !(isStep(line, i) || LINKS.test(line)))
    .join('\n')

// A task's body with its first `done` steps ticked.
export function ticked(body: string, done: number): string {
  let left = done
  return body
    .split('\n')
    .map((line, i) => (isStep(line, i) && left-- > 0 ? line.replace('[ ]', '[x]') : line))
    .join('\n')
}

const LINKS = /^(Needs|Blocks) #\d+(?:(?:,|,? and) #\d+)*\.?\s*$/i

const named = (body: string | null, how: 'needs' | 'blocks'): number[] => {
  const lines = body?.includes('#') ? body.split('\n').slice(1) : []
  const seqs = lines
    .filter((line) => LINKS.exec(line)?.[1]?.toLowerCase() === how)
    .flatMap((line) => Array.from(line.matchAll(/#(\d+)/g), ([, seq]) => Number(seq)))
  return [...new Set(seqs)]
}

// The tasks that have to be finished before this one starts: the ones named in a line of its body
// such as "Needs #3, #4".
export const needsOf = (body: string | null) => named(body, 'needs')

// The tasks already there that have to wait for this one, from a line such as "Blocks #7, #8". A
// task's text can't change, so this is how work found later comes before them.
export const blocksOf = (body: string | null) => named(body, 'blocks')

// A question names who it's for in its first line, as in "For Alex: can we merge?".
export function questionOf(body: string | null): { who: string; what: string } | null {
  const [, who, what] = /^for ([^:\n]{1,80}):\s+(\S.*)/i.exec(body?.trimStart() ?? '') ?? []
  return who && what ? { who, what } : null
}

// Whether an entry moves its task on. The others say how it's going, or that a claim ran out, which
// the clock had already seen to.
export const isTurn = ({ type }: Pick<Entry, 'type'>) =>
  type !== 'comment' && type !== 'step' && type !== 'lapse'

// Pass a file's entries oldest first. A delete starts the file over. A lease is the claim's time
// plus the lease length, and lapses on its own once `asOf` passes it. `unfinished` says whether a
// task in another file still has to be done.
export function deriveTasks(
  entries: Iterable<TaskSource>,
  asOf: number,
  leaseMs = LEASE_MS,
  unfinished: (seq: number) => boolean = () => false,
): TaskView[] {
  const tasks = new Map<number, TaskView>()
  // Lease ends as times, formatted only for the leases still running at the end. The reader runs
  // this for every step through a long file, where most claims are long finished.
  const leases = new Map<TaskView, number>()
  const needs = new Map<TaskView, number[]>()
  for (const entry of entries) {
    if (entry.type === 'delete') {
      tasks.clear()
      leases.clear()
      needs.clear()
      continue
    }
    if (entry.type === 'task') {
      const task: TaskView = {
        seq: entry.seq,
        author: entry.author,
        body: entry.body ?? '',
        createdAt: entry.at,
        status: 'open',
        waitingFor: [],
        holder: null,
        leaseExpiresAt: null,
        steps: { done: 0, total: entry.steps ?? stepsOf(entry.body).length },
      }
      tasks.set(entry.seq, task)
      const needed = entry.needs ?? needsOf(entry.body)
      if (needed.length > 0) needs.set(task, needed)
      for (const seq of entry.needs ? [] : blocksOf(entry.body)) {
        const held = tasks.get(seq)
        if (held) needs.set(held, [...(needs.get(held) ?? []), entry.seq])
      }
      continue
    }
    const task = entry.ref === null ? undefined : tasks.get(entry.ref)
    if (!task) continue
    if (entry.type === 'claim') {
      task.status = 'claimed'
      task.holder = entry.author
      leases.set(task, Date.parse(entry.at) + leaseMs)
    } else if (entry.type === 'step') {
      task.steps.done += 1
    } else if (entry.type === 'stuck') {
      task.status = 'stuck'
      task.holder = null
      leases.delete(task)
    } else if (entry.type === 'answer') {
      task.status = 'open'
    } else if (entry.type === 'response' || entry.type === 'cancel') {
      task.status = entry.type === 'response' ? 'done' : 'cancelled'
      task.holder = null
      leases.delete(task)
    }
  }
  for (const [task, until] of leases) {
    if (until <= asOf) {
      task.status = 'open'
      task.holder = null
    } else {
      task.leaseExpiresAt = new Date(until).toISOString()
    }
  }
  for (const [task, needed] of needs) {
    task.waitingFor = needed.filter((seq) => {
      const other = tasks.get(seq)
      return other ? isUnfinished(other) : unfinished(seq)
    })
    if (task.status === 'open' && task.waitingFor.length > 0) task.status = 'waiting'
  }
  return [...tasks.values()]
}

// The most entries a workspace's log holds. The server refuses the next one, and the reader says when
// a log gets close.
export const LOG_LIMIT = 50_000

// A file view's tasks and its entries each stop at this many items or this many bytes of their
// bodies, so a view stays small enough to send however busy the file gets.
export const FILE_VIEW_LIMITS = { tasks: 100, entries: 100, bytes: 131_072 }

// A string's length in UTF-8, as SQLite stores it, so the reader cuts a view where the server
// does.
export function utf8Length(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code < 0xdc00 && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4
      i += 1
    } else bytes += 3
  }
  return bytes
}

// How many items, taken in order, fit within `count` and `bytes`. The first always fits, so a
// page of the log always moves on.
export function fitting(sizes: Iterable<number>, count: number, bytes: number): number {
  let taken = 0
  let spent = 0
  for (const size of sizes) {
    spent += size
    if (taken === count || (taken > 0 && spent > bytes)) break
    taken += 1
  }
  return taken
}

// Whether there is still something to do about a task.
export const isUnfinished = ({ status }: Pick<TaskView, 'status'>) =>
  status !== 'done' && status !== 'cancelled'

// The tasks a file view shows when they don't all fit: the unfinished ones first, oldest
// first, since they are the ones to work on, then the newest done and cancelled ones. The server
// and the reader both use this, so the reader shows what an agent gets. The server passes the
// sizes of bodies it hasn't read.
export function pickTasks(
  tasks: TaskView[],
  size: (task: TaskView) => number = (task) => utf8Length(task.body),
): TaskView[] {
  const ranked = [
    ...tasks.filter(isUnfinished),
    ...tasks.filter((task) => !isUnfinished(task)).toReversed(),
  ]
  const shown = fitting(ranked.map(size), FILE_VIEW_LIMITS.tasks, FILE_VIEW_LIMITS.bytes)
  return ranked.slice(0, shown).toSorted((a, b) => a.seq - b.seq)
}

// The newest of a file's entries, given oldest first, that a file view shows.
export function pickEntries(entries: Entry[]): Entry[] {
  const sizes = entries.toReversed().map((entry) => utf8Length(entry.body ?? ''))
  return entries.slice(
    entries.length - fitting(sizes, FILE_VIEW_LIMITS.entries, FILE_VIEW_LIMITS.bytes),
  )
}
