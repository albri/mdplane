// A workspace as the reader shows it: its files, their tasks, and who is working. It grows one log
// item at a time. Task states come from the contract's own rules, so the reader and the server
// agree on every one.
import {
  blocksOf,
  changesOf,
  deriveTasks,
  type Entry,
  isTurn,
  type LogItem,
  needsOf,
  overlap,
  questionOf,
  ranOut,
  stepsOf,
  type TaskView,
  type Tier,
} from '@mdplane/contract/core'

export { questionOf, stepsOf, titleOf } from '@mdplane/contract/core'

// Whether a live reader is connected to its workspace's stream. It ends only when the link stops
// working.
export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'ended'

// Where a reader gets the bodies a session doesn't carry. The sample carries all of its own.
export type BodySource = {
  // Starts fetching a write's body, unless it's here already or on its way.
  want: (write: Entry) => void
  // Why the body isn't here, when there's more to say than that it's loading.
  problem: (write: Entry) => { message: string; retry: boolean } | null
  retry: (write: Entry) => void
}

export type Session = {
  workspaceId: string
  name: string | null
  tier: Tier
  host: string
  // Everything the link can see, oldest first, so the whole chain can be checked.
  log: LogItem[]
  // What to show until that has loaded. The log has only what arrives in the meantime.
  opening?: Model | null
  // File bodies by content hash. A write entry carries only the hash.
  bodies: Map<string, string>
  source?: BodySource
  mode: 'recorded' | 'live'
  // Whether it may call someone back to it, as a row of the reader's details.
  notifications?: () => unknown
  // Posts someone's answer to what a task asks, when the link can add to the log.
  // It fails with what to tell them.
  answer?: ((task: Task, author: string, body: string) => Promise<void>) | undefined
  // The name on the link, which is all it can sign as.
  person?: string | null
  // When the workspace deletes itself if nobody writes in it before then. A link to one folder can't
  // see every entry that puts this off, so `end` asks the server again.
  expiresAt: string | null
  end?: () => Promise<string | null>
  timeZone?: string
}

export type Task = TaskView & {
  path: string
  // Everything said about the task, starting with the entry that added it.
  thread: Entry[]
  // The entry that put the task where it is: the one that added it, the claim that took it, the
  // stuck, response, cancel or lapse that ended that claim, or an answer.
  turn: Entry
  // The newest entry that says something about the work. A renewal only keeps the lease, and a mark
  // only says when to take the task.
  latest: Entry
}

// When someone last posted, and the task that was about.
type Heard = Pick<Entry, 'author' | 'at' | 'ref'>
// What an agent is doing: the task it holds, or the last one it needs an answer about.
export type Agent = { name: string; latest: Heard; task: Task | null; asks: Task | null }

// Whether a task can't go on until someone answers: an agent is stuck on it, or it's a question that
// nobody has taken up or answered. The server takes an answer by the same rule.
export const needsAnswer = ({ status, body, thread }: Task) =>
  status === 'stuck' ||
  (status === 'open' && questionOf(body) !== null && !thread.some(({ type }) => type === 'answer'))

// The entry that asks, and the question in it when it names who should answer.
export function askedIn({ status, thread, turn }: Task) {
  const asked = status === 'stuck' ? turn : (thread[0] ?? turn)
  return { asked, question: questionOf(asked.body) }
}

// Whether the last thing to happen to a task was an answer, so an agent can carry on with it.
export const answered = ({ status, turn }: Task) => status === 'open' && turn.type === 'answer'

// What a reader shows: everything when empty, a folder when it ends in a slash, or else one file.
export const inScope = (scope: string, path: string) =>
  scope === '' || (scope.endsWith('/') ? path.startsWith(scope) : path === scope)

// A path's folder with its trailing slash, or nothing for a file at the top.
export const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

// Whether an agent held the task and its claim ran out or was ended, so it's free to take again.
export const lapsed = (task: Task) => task.status === 'open' && task.turn.type === 'lapse'

export const isEntry = (item: LogItem): item is Entry => !('redacted' in item)

// Four characters with a digit among them, as the instructions suggest ending a name.
const bare = (name: string) => name.replace(/-(?=[a-z]*\d)[a-z\d]{4}$/, '')

// Writes and deletes are signed by the link that made them, and a claim that ran out by mdplane
// itself, so their author isn't an agent.
const byAgent = (entry: Entry) =>
  entry.type !== 'write' && entry.type !== 'delete' && !ranOut(entry)

type File = {
  // Since the file was last deleted, which starts it over.
  entries: Entry[]
  threads: Map<number, Entry[]>
  // The file's tasks, until its next entry.
  tasks: Task[] | null
}

export class Model {
  readonly entries: Entry[] = []
  // Claims by whoever already held the task. They keep the lease and say nothing new.
  readonly renewals = new Set<number>()
  // The step that each step entry finished.
  readonly steps = new Map<number, string>()
  // Whose claim ran out, for each entry that says so.
  readonly lapses = new Map<number, string>()
  // The tasks that each task has to wait for: the ones it names, then any later ones that block it.
  readonly needs = new Map<number, number[]>()
  // Every task's own entry, even once its file has been deleted.
  readonly added = new Map<number, Entry>()
  private readonly live: boolean
  private readonly files = new Map<string, File>()
  private readonly finished = new Set<number>()
  // Files with a task that needs one in another file, so what happens there can change them.
  private readonly crossing = new Set<string>()
  private readonly authors = new Map<string, { latest: Heard; order: number }>()
  // How many agents share each short name.
  private readonly shorts = new Map<string, number>()
  // Whether older entries are still to come.
  readonly partial: boolean = false

  constructor(log: LogItem[], { live = false } = {}) {
    this.live = live
    for (const item of log) this.add(item)
  }

  // Time in a recorded session stands at its last entry.
  get now(): number {
    const last = this.entries.at(-1)
    return this.live || !last ? Date.now() : Date.parse(last.at)
  }

  // Takes the log's next item. One outside the link's folder has nothing to show.
  add(item: LogItem): void {
    if (!isEntry(item)) return
    this.entries.push(item)
    if (byAgent(item)) this.heard(item)
    if (item.type === 'delete') {
      this.files.delete(item.path)
      this.crossed()
      return
    }
    let file = this.files.get(item.path)
    if (!file) {
      file = { entries: [], threads: new Map(), tasks: null }
      this.files.set(item.path, file)
    }
    if (item.type === 'task') {
      this.added.set(item.seq, item)
      file.threads.set(item.seq, [item])
      this.wait(item.seq, needsOf(item.body))
      for (const seq of blocksOf(item.body)) if (this.has(seq)) this.wait(seq, [item.seq])
    } else if (item.ref !== null) {
      const thread = file.threads.get(item.ref)
      if (item.type === 'claim' && thread && renews(item, thread)) this.renewals.add(item.seq)
      if (item.type === 'step' && thread) this.steps.set(item.seq, nextStep(thread))
      if (ranOut(item)) this.lapses.set(item.seq, thread?.findLast(isTurn)?.author ?? '')
      thread?.push(item)
      if (thread && (item.type === 'response' || item.type === 'cancel')) {
        this.finished.add(item.ref)
        this.crossed()
      }
    }
    file.entries.push(item)
    file.tasks = null
  }

  protected heard(latest: Heard): void {
    const { author } = latest
    const order = this.orderOf(author)
    if (!this.authors.has(author)) {
      const short = bare(author)
      this.shorts.set(short, (this.shorts.get(short) ?? 0) + 1)
    }
    this.authors.set(author, { latest, order })
  }

  private wait(task: number, needs: number[]): void {
    if (needs.length === 0) return
    this.needs.set(task, [...(this.needs.get(task) ?? []), ...needs])
    const path = this.added.get(task)?.path ?? ''
    if (needs.some((seq) => this.added.get(seq)?.path !== path)) this.crossing.add(path)
    const file = this.files.get(path)
    if (file) file.tasks = null
  }

  private crossed(): void {
    for (const path of this.crossing) {
      const file = this.files.get(path)
      if (file) file.tasks = null
    }
  }

  // The number of the newest entry.
  get last(): number {
    return this.entries.at(-1)?.seq ?? 0
  }

  get paths(): string[] {
    return [...this.files.keys()].toSorted()
  }

  // Every version of a file's brief since it was last deleted, oldest first.
  versions(path: string): Entry[] {
    return this.files.get(path)?.entries.filter((e) => e.type === 'write') ?? []
  }

  tasks(scope = ''): Task[] {
    return [...this.files].flatMap(([path, file]) =>
      inScope(scope, path) ? this.derive(path, file) : [],
    )
  }

  // The entry with this number, if the link can see it.
  entry(seq: number): Entry | null {
    return this.entries.find((entry) => entry.seq === seq) ?? null
  }

  // Who added a task, when it wasn't whoever set the job up and added the first one.
  broughtBy({ path, seq }: Task): string | null {
    const threads = this.files.get(path)?.threads
    const [first] = threads?.values().next().value ?? []
    const author = threads?.get(seq)?.[0]?.author
    return author && author !== first?.author ? author : null
  }

  // Whether a task is still there to open, which it isn't once its file has been deleted.
  has(seq: number): boolean {
    return this.files.get(this.added.get(seq)?.path ?? '')?.threads.has(seq) ?? false
  }

  task(seq: number): Task | null {
    const path = this.added.get(seq)?.path ?? ''
    const file = this.files.get(path)
    return (file && this.derive(path, file).find((task) => task.seq === seq)) ?? null
  }

  // The other claimed tasks, in any file, that may change the same files as this one.
  overlaps({ seq, body }: Task): number[] {
    const files = changesOf(body)
    if (files.length === 0) return []
    return this.tasks()
      .filter((task) => task.status === 'claimed' && task.seq !== seq)
      .filter((task) => overlap(files, changesOf(task.body)))
      .map((task) => task.seq)
  }

  // Everyone who has posted, in the order they arrived, with the task each one holds.
  agents(): Agent[] {
    const held = new Map<string, Task>()
    const asking = new Map<string, Task>()
    for (const task of this.tasks()) {
      if (task.holder) held.set(task.holder, task)
      else if (needsAnswer(task)) asking.set(askedIn(task).asked.author, task)
    }
    return Array.from(this.authors, ([name, { latest }]) => ({
      name,
      latest,
      task: held.get(name) ?? null,
      asks: asking.get(name) ?? null,
    }))
  }

  // An agent's name without the random characters that keep it apart from others, unless they're
  // what does.
  shortName(name: string): string {
    const short = bare(name)
    return this.shorts.get(short) === 1 ? short : name
  }

  // Where an agent comes among everyone who has posted. The log only grows, so it never changes.
  orderOf(name: string): number {
    return this.authors.get(name)?.order ?? this.authors.size
  }

  private derive(path: string, file: File): Task[] {
    if (file.tasks) return file.tasks
    const entries = file.entries.map((entry) =>
      entry.type === 'task' ? { ...entry, needs: this.needs.get(entry.seq) ?? [] } : entry,
    )
    const unfinished = (seq: number) => this.has(seq) && !this.finished.has(seq)
    file.tasks = deriveTasks(entries, unfinished).flatMap((view) => {
      const thread = file.threads.get(view.seq)
      const added = thread?.[0]
      if (!thread || !added) return []
      const news = (e: Entry) => e.type !== 'mark' && !this.renewals.has(e.seq)
      const turn = thread.findLast((e) => isTurn(e) && news(e)) ?? added
      return [{ ...view, path, thread, turn, latest: thread.findLast(news) ?? added }]
    })
    return file.tasks
  }
}

// Whether a claim renews the lease: it comes from whoever holds it. One that says nothing isn't in
// the log, except from before renewals left it. Any other claim takes the task afresh, even from an
// author who held it before.
function renews(claim: Entry, thread: Entry[]): boolean {
  const last = thread.findLast(isTurn)
  return last?.type === 'claim' && last.author === claim.author
}

// The first step that a task's thread hasn't finished.
const nextStep = (thread: Entry[]): string =>
  stepsOf(thread[0]?.body ?? null)[thread.filter((e) => e.type === 'step').length] ?? ''

// One entry as a sentence, for screen readers.
export function describe(entry: Entry): string {
  const { author, ref } = entry
  switch (entry.type) {
    case 'write':
      return `The brief of ${entry.path} is at version ${entry.version ?? 1}`
    case 'delete':
      return `${entry.path} was deleted`
    case 'task':
      return `${author} added task #${entry.seq}`
    case 'claim':
      return `${author} started task #${ref}`
    case 'comment':
      return ref === null ? `${author} posted` : `${author} posted on task #${ref}`
    case 'step':
      return `${author} finished a step of task #${ref}`
    case 'stuck':
      return `${author} is stuck on task #${ref}`
    case 'answer':
      return `${author} answered task #${ref}`
    case 'response':
      return `${author} finished task #${ref}`
    case 'cancel':
      return `${author} cancelled task #${ref}`
    case 'mark':
      return `${author} marked task #${ref}`
    case 'lapse':
      return ranOut(entry) ? `A claim on task #${ref} ran out` : `${author} freed task #${ref}`
  }
}
