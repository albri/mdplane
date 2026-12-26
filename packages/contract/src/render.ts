// Markdown views for agents. JSON clients get the contract's types; these are for reading.
import { instructions, start, task as taskInstructions } from './generated/instructions.gen.ts'
import type {
  Entry,
  FileView,
  Link,
  LogPage,
  SearchResults,
  TaskThread,
  TaskView,
  Workspace,
} from './generated/types.gen.ts'
import { firstLine, isPutOff, isUnfinished, ticked } from './tasks.ts'

const time = (iso: string) => `${iso.slice(11, 16)} UTC`
const dateTime = (iso: string) => `${iso.slice(0, 10)} ${time(iso)}`

// Continuation lines are indented so a multi-line body stays inside its list item.
const indent = (text: string) => text.replaceAll('\n', '\n  ')

const TITLE_CHARS = 120

const numbered = (tasks: number[]) => tasks.map((seq) => `#${seq}`).join(', ')

function standing(task: TaskView): string {
  const { done, total } = task.steps
  const steps = total > 0 && isUnfinished(task) ? `, ${done} of ${total} steps done` : ''
  if (task.status === 'claimed') {
    // A view of the past doesn't know when the claims in it ended.
    const until = task.leaseExpiresAt ? ` until ${time(task.leaseExpiresAt)}` : ''
    return `claimed by ${task.holder}${until}${steps}`
  }
  const wait = task.status === 'waiting' ? ` for ${numbered(task.waitingFor)}` : ''
  return `${task.status}${wait}${steps}`
}

// One that's put off says so in place of `open`, so it doesn't look free to take.
function status(task: TaskView): string {
  const { level, labels } = task
  const where =
    isPutOff(task) && task.status === 'open'
      ? 'later'
      : `${standing(task)}${level ? `, ${level}` : ''}`
  return labels ? `${where} [${labels.join(', ')}]` : where
}

// `where` names the entry's file, for a list that isn't about one.
function entryLine(entry: Entry, where = ''): string {
  const about = entry.ref === null ? '' : ` on #${entry.ref}`
  const detail =
    entry.type === 'write'
      ? `version ${entry.version}`
      : entry.type === 'delete'
        ? 'deleted the file'
        : (entry.body ?? '')
  const said = detail === '' ? '' : `: ${indent(detail)}`
  return `- #${entry.seq} ${time(entry.at)} ${entry.author}, ${entry.type}${about}${where}${said}`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// An agent with nothing left to start is told what to wait for. Ones that weren't told left, and a
// task whose holder had gone stayed undone.
function held(tasks: TaskView[]): string[] {
  const ends = tasks.flatMap((task) =>
    task.status === 'claimed' && task.leaseExpiresAt ? [task.leaseExpiresAt] : [],
  )
  const [next] = ends.toSorted()
  if (!next || tasks.some((task) => task.status === 'open' && !isPutOff(task))) return []
  const claims = plural(ends.length, 'task is claimed and not', 'tasks are claimed and not')
  return [
    '',
    `Don't stop yet: ${claims} finished. An agent can go quiet, and then its task opens again when its claim runs out, the next at ${time(next)}. Unless it's yours, keep waiting: a \`lapse\` entry will say so.`,
  ]
}

// The ones that are put off count as `later`, whatever they wait for.
export type TaskCounts = Record<TaskView['status'] | 'later', number>
const COUNTED = ['open', 'waiting', 'claimed', 'stuck', 'later', 'done', 'cancelled'] as const

export function tallyTasks(tasks: TaskView[]): TaskCounts {
  const counts: TaskCounts = {
    open: 0,
    waiting: 0,
    claimed: 0,
    stuck: 0,
    later: 0,
    done: 0,
    cancelled: 0,
  }
  for (const task of tasks) counts[isPutOff(task) ? 'later' : task.status] += 1
  return counts
}

// Done and cancelled tasks aren't listed, so the counts are how an agent tells finished work from
// none at all.
function tally(counts: TaskCounts): string {
  const parts = COUNTED.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${s}`)
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}

// A task in full, to work on.
const taskLines = (task: TaskView) =>
  `- #${task.seq} ${status(task)}: ${indent(ticked(task.body, task.steps.done))} (from ${task.author})`

// What an agent has to know about the tasks that are put off, which it may never have been told.
const LATER = "For later, so don't take these or wait for them"

const titleLine = (task: TaskView) =>
  `- #${task.seq} ${status(task)}: ${firstLine(task.body, TITLE_CHARS)}`

// A finished one, in a line.
const doneLine = ({ seq, status: ended, body, result }: TaskView) =>
  `- #${seq} ${ended}: ${firstLine(body, TITLE_CHARS)}${result ? ` → ${result}` : ''}`

// `label` is the one that `tasks` were narrowed to, if any.
export function renderFile(view: FileView, tier: Link['tier'], label?: string): string {
  const { omitted, path } = view
  const log = `\`GET $URL/log?path=${path}&after=${view.since}\``
  const left = view.tasks.filter((task) => isUnfinished(task) && !isPutOff(task))
  const later = view.tasks.filter(isPutOff)
  const finished = view.tasks.filter((task) => !isUnfinished(task))
  const none =
    later.length > 0
      ? 'No task is left to do now.'
      : finished.length > 0
        ? 'Every task is finished.'
        : 'No tasks yet.'
  // Only a link that can claim, and only when the file is read as it is now.
  const canTakeOver = tier !== 'r' && view.at === view.head.seq
  return [
    view.body.trimEnd(),
    '',
    '---',
    '',
    `## Tasks in ${path}${label ? ` labelled ${label}` : ''}`,
    '',
    left.length > 0 ? left.map(taskLines).join('\n') : none,
    ...(canTakeOver ? held(view.tasks) : []),
    ...(later.length > 0
      ? ['', `${LATER}. \`GET $URL/tasks/{seq}\` reads all of one:`, '', ...later.map(titleLine)]
      : []),
    ...(finished.length > 0
      ? [
          '',
          'Finished, with what each came to. `GET $URL/tasks/{seq}` reads all of one:',
          '',
          ...finished.map(doneLine),
        ]
      : []),
    ...(omitted.tasks > 0
      ? [
          '',
          `${plural(omitted.tasks, 'more task isn’t', 'more tasks aren’t')} shown. \`GET $URL/search?q={words}\` finds one.`,
        ]
      : []),
    '',
    '## Log',
    '',
    omitted.entries
      ? `Some of what the tasks above don’t say. **Older entries are left out**: \`GET $URL/tasks/{seq}\` has more about one task, and ${log} reads the whole log of this file.`
      : `What the tasks above don’t say. ${log} reads the whole log of this file.`,
    '',
    view.entries.map((entry) => entryLine(entry)).join('\n'),
    '',
    `Version ${view.version} of ${path}, as of entry ${view.at}. The workspace log is at entry ${view.head.seq}.`,
    '',
  ].join('\n')
}

// The brief alone, for a link to one task: `GET $URL` has the task and what was said about it.
export const renderBrief = ({ path, version, body }: FileView): string =>
  `${body.trimEnd()}\n\n---\n\nVersion ${version} of ${path}.\n`

// `alone` is for a link to one task, whose log has nothing else in it.
export const renderTask = (
  { path, head, task, entries, omitted }: TaskThread,
  alone = false,
): string =>
  [
    `## Task in ${path}`,
    '',
    taskLines(task),
    '',
    '## Log',
    '',
    ...(omitted.entries
      ? [
          `**Older entries about it are left out.** ${
            alone
              ? '`GET $URL/log?after=0` has them all.'
              : `\`GET $URL/log?path=${path}&after=${task.seq}\` has them, among the others of this file.`
          }`,
          '',
        ]
      : []),
    entries.length > 0
      ? entries
          .map((entry) => entryLine(entry, entry.path === path ? '' : ` in ${entry.path}`))
          .join('\n')
      : 'Nothing has been said about it yet.',
    '',
    alone
      ? `The last entry this link can see is ${head.seq}.`
      : `The workspace log is at entry ${head.seq}.`,
    '',
  ].join('\n')

// The cursor comes before anything that someone wrote, so a script can trust the first line. An entry
// outside the link's folder still has a line, or an agent woken by one would see no reason for it.
export function renderLog({ entries, cursor, head }: LogPage, path?: string): string {
  if (entries.length === 0) return `No entries. Cursor: ${cursor}\n`
  const lines = entries.map((item) =>
    'redacted' in item
      ? `- #${item.seq} outside your folder`
      : entryLine(item, path ? '' : ` in ${item.path}`),
  )
  return `Cursor: ${cursor} of ${head.seq}\n\n${lines.join('\n')}\n`
}

export function renderSearch({ results }: SearchResults): string {
  if (results.length === 0) return 'Nothing found.\n'
  const lines = results.map(
    ({ path, seq, snippet }) =>
      `- ${seq === null ? 'The body of' : `#${seq} in`} ${path}: ${indent(snippet)}`,
  )
  return `${lines.join('\n')}\n`
}

function scopeLine(link: Link): string {
  return link.folder === null ? '' : ` This link is limited to the \`${link.folder}\` folder.`
}

// An agent can be handed a person's link by mistake.
function nameLines({ name }: Link): string[] {
  if (name === null) return []
  return [
    `This is ${name}'s own link, and signs every entry as \`${name}\`. If you are an agent, don't add entries with it: ask for an append link of your own.`,
    '',
  ]
}

// `tasks` has each file's in order. `counts` covers all of them, when `tasks` holds only the
// unfinished ones, and `label` is the one that both were narrowed to, if any.
export function renderNow(
  workspace: Workspace,
  tasks: Record<string, TaskView[]>,
  counts: Record<string, TaskCounts> = {},
  label?: string,
): string {
  const name = workspace.name === null ? 'This workspace' : `The workspace \`${workspace.name}\``
  const expiry =
    workspace.expiresAt === null
      ? ''
      : ` It is deleted at ${dateTime(workspace.expiresAt)} unless someone writes in it before then.`
  const lines = [
    '## Right now',
    '',
    `${name} is at log entry ${workspace.head.seq}.${expiry}${scopeLine(workspace.link)}`,
    '',
    ...nameLines(workspace.link),
    ...(label ? [`Only the tasks labelled ${label} are listed and counted.`, ''] : []),
  ]
  if (workspace.files.length === 0) {
    lines.push(
      workspace.link.tier === 'w'
        ? 'There are no files yet. Create one with `PUT $URL/files/{path}`.'
        : 'There are no files yet.',
      '',
    )
  }
  for (const file of workspace.files) {
    const all = tasks[file.path] ?? []
    const counted = counts[file.path] ?? tallyTasks(all)
    lines.push(`- \`${file.path}\`, version ${file.version}${tally(counted)}`)
    const left = all.filter(isUnfinished)
    const later = left.filter(isPutOff)
    lines.push(...left.filter((task) => !isPutOff(task)).map((task) => `  ${titleLine(task)}`))
    if (later.length > 0) {
      lines.push(`  - ${LATER}:`, ...later.map((task) => `    ${titleLine(task)}`))
    }
  }
  return `${lines.join('\n').trimEnd()}\n`
}

// What `GET $URL` returns to an agent: how to use its link, then what is happening now.
export function renderInstructions(
  workspace: Workspace,
  tasks: Record<string, TaskView[]>,
  counts: Record<string, TaskCounts> = {},
  label?: string,
): string {
  return `${instructions[workspace.link.tier].trimEnd()}\n\n${renderNow(workspace, tasks, counts, label)}`
}

// What `GET $URL` returns to an agent whose link is to one task, with its requests as it can send them.
export function renderTaskInstructions(thread: TaskThread): string {
  const how = taskInstructions
    .replaceAll('{{path}}', () => thread.path)
    .replaceAll('{{task}}', String(thread.task.seq))
  return `${how.trimEnd()}\n\n${renderTask(thread, true)}`
}

// What `GET /` returns to an agent that has no link yet, with requests addressed to this server.
export const renderStart = (origin: string): string => start.replaceAll('{{origin}}', origin)
