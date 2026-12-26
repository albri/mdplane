// How a task's status follows from the entries that refer to it. The server uses this to accept
// or refuse appends, and the reader uses it to draw the board, so both agree on every state.
import type { Entry, Level, TaskView } from './generated/types.gen.ts'

// The parts of an entry that statuses follow from.
export type TaskSource = Pick<Entry, 'seq' | 'at' | 'type' | 'author' | 'ref' | 'body'> & {
  // How many steps a task has and which tasks it needs, from a server that hasn't read all of its
  // body. These needs already include the later tasks that block it.
  steps?: number
  needs?: number[]
}

// The first line of a text that says something: a task's title, or what a response came to.
export const titleOf = (body: string | null) => body?.trimStart().split('\n', 1)[0]?.trimEnd() ?? ''

// The same line, cut to at most `max` characters, but not between the two halves of an emoji.
export function firstLine(body: string | null, max: number): string {
  const line = titleOf(body)
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…` : line
}

// What a finished task came to: the first line of the entry that ended it. Agents are asked to put
// what matters most there, so another one seldom has to read the rest. A heading or a single word,
// such as "Done.", says too little, so the line after it comes along.
export function resultOf(body: string): string {
  const first = titleOf(body)
  const more = /^#+ |^\S+$/.test(first) ? titleOf(body.trimStart().slice(first.length)) : ''
  return firstLine(`${first} ${more}`, 240)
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

// The most of a task's paths that are compared, so no text makes a claim slow, and the most tasks that
// the reply to one names.
export const CHANGES_LIMIT = 20

// The files a task changes, from a line such as "Changes: api/orders.ts, docs/*". A line with other
// words in it is prose, and so is a name without a `/`, a `.` or a `*`, such as "none".
export const changesOf = (body: string | null): string[] =>
  [...(body?.matchAll(/\nChanges:(.*)/gi) ?? [])]
    .flatMap(([, line = '']) => {
      const paths = line
        .replaceAll('`', '')
        .trim()
        .replace(/\.$/, '')
        .split(/, *(?:and )?| and /)
      return paths.some((path) => /\s/.test(path)) ? [] : paths
    })
    .filter((path) => /[/.*]/.test(path))
    .map((path) => path.replace(/^(\.?\/)+|\/$/g, ''))
    .slice(0, CHANGES_LIMIT)

// A path covers itself and everything under it. One with a `*` covers all that starts with what comes
// before that.
function covers(path: string, other: string): boolean {
  const [start = '', ...more] = path.split('*')
  const [its = ''] = other.split('*')
  return more.length > 0 ? its.startsWith(start) : `${its}/`.startsWith(`${start}/`)
}

// Whether two tasks may change the same files. Nothing here sees the repository, so only the text of
// their paths counts, and it would rather warn once too often than miss one.
export const overlap = (some: string[], others: string[]): boolean =>
  some.some((a) => others.some((b) => covers(a, b) || covers(b, a)))

// A question names who it's for in its first line, as in "For Alex: can we merge?". A name or a role is
// short and has none of these words, which tells it from work such as "For the header and the footer:
// one set of colours".
export function questionOf(body: string | null): { who: string; what: string } | null {
  const [, who, what] = /^for ([^:\n]{1,80}):\s+(\S.*)/i.exec(body?.trimStart() ?? '') ?? []
  if (!who || !what || who.split(' ').length > 3) return null
  return /(^| )(the|an?|and)( |$)/i.test(who) ? null : { who, what }
}

// Whether an entry moves its task on. The others say how it's going, or when to take it.
export const isTurn = ({ type }: Pick<Entry, 'type'>) =>
  type !== 'comment' && type !== 'step' && type !== 'mark'

// A task's level and labels, without the ones that nobody set.
export type Mark = { level?: Level | undefined; labels?: string[] | undefined }

export const isLabelled = ({ labels = [] }: Mark, label: string) =>
  labels.some((one) => one.toLowerCase() === label.toLowerCase())

// What a mark entry says: all that holds for its task from then on, so the newest one is enough. It's
// text in the body because that's what an entry's hash covers, and a page from before there were
// marks still has to find the chain unbroken.
export function markBody({ level = 'normal', labels = [] }: Mark): string {
  return `Level: ${level}${labels.length > 0 ? `\nLabels: ${labels.join(', ')}` : ''}`
}

export function markOf(body: string | null): Mark {
  const [, level, labels] = /^Level: (\w+)(?:\nLabels: (.+))?$/.exec(body ?? '') ?? []
  return {
    ...((level === 'first' || level === 'later') && { level }),
    ...(labels && { labels: labels.split(', ') }),
  }
}

const rank = ({ level }: Mark) => (level === 'first' ? 0 : level === 'later' ? 2 : 1)

// The order that every list of tasks to do has: by level, and by age within each.
export const inOrder = (a: Mark & { seq: number }, b: Mark & { seq: number }) =>
  rank(a) - rank(b) || a.seq - b.seq

// Whether a task is written down for later and nobody has taken it up. Lists keep these apart, so none
// looks free to take.
export const isPutOff = ({ status, level }: Pick<TaskView, 'status' | 'level'>) =>
  level === 'later' && (status === 'open' || status === 'waiting')

// Signs the entries a workspace adds itself, so nobody else can.
export const SELF = 'mdplane'

// Whether an entry says that a claim ran out. Any other lapse is by someone who ended the claim.
export const ranOut = ({ type, author }: Pick<Entry, 'type' | 'author'>) =>
  type === 'lapse' && author === SELF

// Pass a file's entries oldest first. A delete starts the file over. The newest turn alone says where
// a task stands, so the earlier ones can be left out. A claim holds its task until the log says that
// it's over, however long that is: a renewal isn't in the log, but a claim that ran out is.
// `unfinished` says whether a task that isn't among these still has to be done, and `leases` when the
// running claims end, from a server that knows.
export function deriveTasks(
  entries: Iterable<TaskSource>,
  unfinished: (seq: number) => boolean = () => false,
  leases: ReadonlyMap<number, number> = new Map(),
): TaskView[] {
  const tasks = new Map<number, TaskView>()
  const needs = new Map<TaskView, number[]>()
  for (const entry of entries) {
    if (entry.type === 'delete') {
      tasks.clear()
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
        result: null,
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
    } else if (entry.type === 'step') {
      task.steps.done += 1
    } else if (entry.type === 'mark') {
      delete task.level
      delete task.labels
      Object.assign(task, markOf(entry.body))
    } else if (entry.type === 'stuck') {
      task.status = 'stuck'
      task.holder = null
    } else if (entry.type === 'answer' || entry.type === 'lapse') {
      task.status = 'open'
      task.holder = null
    } else if (entry.type === 'response' || entry.type === 'cancel') {
      task.status = entry.type === 'response' ? 'done' : 'cancelled'
      task.result = resultOf(entry.body ?? '')
      task.holder = null
    }
  }
  for (const [seq, end] of leases) {
    const task = tasks.get(seq)
    if (task?.status === 'claimed') task.leaseExpiresAt = new Date(end).toISOString()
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

// The close code that tells a live connection there is more backlog than one connection sends.
export const MORE_BACKLOG = 4000

// A file view's tasks and its entries each stop at this many items. The unfinished tasks and the
// entries also stop at this many bytes of their bodies, so a view stays small enough to send however
// busy the file gets. Agents pay for all of it before each task, so few of the tasks are finished ones.
export const FILE_VIEW_LIMITS = { tasks: 100, finished: 20, entries: 100, bytes: 131_072 }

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

// The tasks a file view shows. The ones finished last always have a place, because the view leaves out
// the entries that say how they ended. One that was added long ago can be the last to finish, so they
// go by the entry that ended them. The rest is for the unfinished ones, in order. `size` says how many
// bytes a task's body has.
export function pickTasks<T extends TaskView & { turn: Pick<Entry, 'seq'> }>(
  tasks: T[],
  size: (task: T) => number,
): T[] {
  const finished = tasks
    .filter((task) => !isUnfinished(task))
    .toSorted((a, b) => b.turn.seq - a.turn.seq)
    .slice(0, FILE_VIEW_LIMITS.finished)
  const left = tasks.filter(isUnfinished).toSorted(inOrder)
  const room = FILE_VIEW_LIMITS.tasks - finished.length
  const shown = left.slice(0, fitting(left.map(size), room, FILE_VIEW_LIMITS.bytes))
  return [...finished, ...shown].toSorted(inOrder)
}

// The entries of a file, given and returned oldest first, that say what the list of its tasks
// doesn't. The list has the tasks, their levels and labels, who has claimed them and what the
// finished ones came to, so what led to a result is left out. What was said about it since stays: it
// can say that the result no longer holds. So does a claim that says something. The landing page
// picks from its sample with this, and the server asks SQLite for the same ones.
export function unsaid(entries: Entry[]): Entry[] {
  const ends = new Map(
    entries
      .filter(({ type }) => type === 'response' || type === 'cancel')
      .map(({ ref, seq }) => [ref, seq]),
  )
  return entries.filter(
    ({ seq, type, ref, body }) =>
      type !== 'task' &&
      type !== 'mark' &&
      (type !== 'claim' || body !== null) &&
      seq > (ends.get(ref) ?? 0),
  )
}
