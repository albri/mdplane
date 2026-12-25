// Markdown views for agents. JSON clients get the contract's types; these are for reading.
import { instructions, start } from './generated/instructions.gen.ts'
import type { Entry, FileView, Link, TaskView, Workspace } from './generated/types.gen.ts'
import { isUnfinished, ticked } from './tasks.ts'

const time = (iso: string) => `${iso.slice(11, 16)} UTC`
const dateTime = (iso: string) => `${iso.slice(0, 10)} ${time(iso)}`

// Continuation lines are indented so a multi-line body stays inside its list item.
const indent = (text: string) => text.replaceAll('\n', '\n  ')

const firstLine = (text: string, max = 120) => {
  const line = text.split('\n', 1)[0] ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

const numbered = (tasks: number[]) => tasks.map((seq) => `#${seq}`).join(', ')

function status(task: TaskView): string {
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

function entryLine(entry: Entry): string {
  const about = entry.ref === null ? '' : ` on #${entry.ref}`
  const detail =
    entry.type === 'write'
      ? `version ${entry.version}`
      : entry.type === 'delete'
        ? 'deleted the file'
        : (entry.body ?? '')
  return `- #${entry.seq} ${time(entry.at)} ${entry.author}, ${entry.type}${about}: ${indent(detail)}`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// An agent with nothing left to start is told what to wait for. Ones that weren't told left, and a
// task whose holder had gone stayed undone.
function held(tasks: TaskView[]): string[] {
  const ends = tasks.flatMap((task) =>
    task.status === 'claimed' && task.leaseExpiresAt ? [task.leaseExpiresAt] : [],
  )
  const [next] = ends.toSorted()
  if (!next || tasks.some((task) => task.status === 'open')) return []
  const claims = plural(ends.length, 'task is claimed and not', 'tasks are claimed and not')
  return [
    '',
    `Don't stop yet: ${claims} finished. An agent can go quiet, and then its task opens again when its claim runs out, the next at ${time(next)}. Unless it's yours, keep waiting: a \`lapse\` entry will say so.`,
  ]
}

export type TaskCounts = Record<TaskView['status'], number>
const STATUSES = ['open', 'waiting', 'claimed', 'stuck', 'done', 'cancelled'] as const

export function tallyTasks(tasks: TaskView[]): TaskCounts {
  const counts: TaskCounts = { open: 0, waiting: 0, claimed: 0, stuck: 0, done: 0, cancelled: 0 }
  for (const task of tasks) counts[task.status] += 1
  return counts
}

// Done and cancelled tasks aren't listed, so the counts are how an agent tells finished work from
// none at all.
function tally(counts: TaskCounts): string {
  const parts = STATUSES.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${s}`)
  return parts.length > 0 ? `: ${parts.join(', ')}` : ''
}

export function renderFile(view: FileView, tier: Link['tier']): string {
  const tasks = view.tasks.map(
    (task) =>
      `- #${task.seq} ${status(task)}: ${indent(ticked(task.body, task.steps.done))} (from ${task.author})`,
  )
  const { omitted } = view
  // Only a link that can claim, and only when the file is read as it is now.
  const canTakeOver = tier !== 'r' && view.at === view.head.seq
  return [
    view.body.trimEnd(),
    '',
    '---',
    '',
    `## Tasks in ${view.path}`,
    '',
    tasks.length > 0 ? tasks.join('\n') : 'No tasks yet.',
    ...(canTakeOver ? held(view.tasks) : []),
    ...(omitted.tasks > 0
      ? [
          '',
          `${plural(omitted.tasks, 'more task isn’t', 'more tasks aren’t')} shown. Each is a \`task\` entry at \`GET $URL/log?path=${view.path}&after=${view.since}\`.`,
        ]
      : []),
    '',
    '## Log',
    '',
    ...(omitted.entries > 0
      ? [
          `The newest ${view.entries.length} entries. ${plural(omitted.entries, 'older entry is', 'older entries are')} at \`GET $URL/log?path=${view.path}&after=${view.since}\`.`,
          '',
        ]
      : []),
    view.entries.map(entryLine).join('\n'),
    '',
    `Version ${view.version} of ${view.path}, as of entry ${view.at}. The workspace log is at entry ${view.head.seq}.`,
    '',
  ].join('\n')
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

// `counts` covers every task in each file, when `tasks` holds only the unfinished ones.
export function renderNow(
  workspace: Workspace,
  tasks: Record<string, TaskView[]>,
  counts: Record<string, TaskCounts> = {},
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
    for (const task of all.filter(isUnfinished))
      lines.push(`  - #${task.seq} ${status(task)}: ${firstLine(task.body)}`)
  }
  return `${lines.join('\n').trimEnd()}\n`
}

// What `GET $URL` returns to an agent: how to use its link, then what is happening now.
export function renderInstructions(
  workspace: Workspace,
  tasks: Record<string, TaskView[]>,
  counts: Record<string, TaskCounts> = {},
): string {
  return `${instructions[workspace.link.tier].trimEnd()}\n\n${renderNow(workspace, tasks, counts)}`
}

// What `GET /` returns to an agent that has no link yet, with requests addressed to this server.
export const renderStart = (origin: string): string => start.replaceAll('{{origin}}', origin)
