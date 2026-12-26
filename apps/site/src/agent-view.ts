// What the landing page shows of the sample session, written into it when the site is built: lines of
// its log, the file as an agent reads it, and the instructions an append link returns. The last two
// come from the contract's own code.
import { type FileView, unsaid } from '@mdplane/contract/core'
import { renderFile, renderInstructions } from '@mdplane/contract/render'
import { Model } from './model.ts'
import { type Sample, SAMPLE_FILE } from './sample.ts'

// How long a claim holds a task on mdplane.dev, unless it asks for longer or its holder renews it.
export const LEASE_MS = 10 * 60 * 1000

// The sample's tasks, each running claim with the end that the server would add: a lease's length
// after the last thing its holder posted on the task.
const tasksOf = (model: Model) =>
  model.tasks().map((task) => {
    const last = task.thread.findLast((entry) => entry.author === task.holder)
    if (task.holder === null || !last) return task
    return { ...task, leaseExpiresAt: new Date(Date.parse(last.at) + LEASE_MS).toISOString() }
  })

// What an agent gets from `GET $URL/files/{path}`.
export function fileView({ log, bodies }: Sample): string {
  const model = new Model(log)
  const write = model.versions(SAMPLE_FILE).at(-1)
  const last = log.at(-1)
  if (!write || !last) return ''
  const view: FileView = {
    path: SAMPLE_FILE,
    at: last.seq,
    head: { seq: last.seq, hash: last.hash },
    version: write.version ?? 1,
    contentHash: write.contentHash ?? '',
    body: bodies.get(write.contentHash ?? '') ?? '',
    since: 0,
    tasks: tasksOf(model),
    // The sample is far too short for a view to have to cut it.
    entries: unsaid(log),
    omitted: { tasks: 0, entries: false },
  }
  return renderFile(view, 'a')
}

// The real instructions an append link gets, with "Right now" computed from the sample.
export function agentInstructions({ log, workspaceId, name }: Sample): string {
  const model = new Model(log)
  const write = model.versions(SAMPLE_FILE).at(-1)
  const [first] = log
  const last = log.at(-1)
  if (!write || !first || !last) return ''
  return renderInstructions(
    {
      id: workspaceId,
      name,
      expiresAt: null,
      pushKey: null,
      link: {
        id: 'ln_Hq8Tz3Vn6Ry1',
        tier: 'a',
        folder: null,
        name: null,
        task: null,
        createdAt: first.at,
      },
      head: { seq: last.seq, hash: last.hash },
      files: [
        {
          path: SAMPLE_FILE,
          version: write.version ?? 1,
          contentHash: write.contentHash ?? '',
          updatedAt: write.at,
          lastSeq: last.seq,
        },
      ],
    },
    { [SAMPLE_FILE]: tasksOf(model) },
  )
}

// The instructions are hard-wrapped at 80 columns, and wrapped again to a phone's width each of
// those breaks would leave a word or two on a line of its own. So a paragraph's lines are joined
// for the screen to wrap; code keeps its lines, and the words are the agent's.
export function reflow(text: string): string {
  const out: string[] = []
  let fenced = false
  // The indent a paragraph's further lines have, while one is open.
  let hang = -1
  for (const line of text.split('\n')) {
    const rest = line.trimStart()
    const indent = line.length - rest.length
    if (rest.startsWith('```')) fenced = !fenced
    const marker = /^(?:- |\d+\. )/.exec(rest)?.[0]
    if (fenced || rest === '' || rest.startsWith('#') || rest.startsWith('```')) {
      out.push(line)
      hang = -1
    } else if (!marker && indent === hang) {
      out[out.length - 1] += ` ${rest}`
    } else {
      out.push(line)
      hang = indent + (marker?.length ?? 0)
    }
  }
  return out.join('\n')
}

const ENTRY_LINE =
  /^(- #\d+ \d\d:\d\d UTC )(\S+), (write|delete|task|claim|comment|response|cancel|lapse)(.*)$/
const BAND = /^(---|## .*)$/
// A list item, bulleted or numbered and at any depth, or a line indented by two spaces or more, as
// an item's further lines and its code are. Each hangs by what the match covers, so its wrapped
// text lines up under the text after its marker or indent.
const ITEM = /^(?: *(?:- |\d+\. )| {2,})/

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const escape = (text = '') => text.replace(/[&<>]/g, (c) => ESCAPES[c] ?? c)

// Markdown as an agent reads it, as HTML with entry types coloured.
export function highlight(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const entry = ENTRY_LINE.exec(line)
      if (entry) {
        const [, lead, author, type, rest] = entry
        return `<span class="li">${escape(lead)}<span class="m">${escape(author)}</span>, <span class="ty ty-${type}">${type}</span>${escape(rest)}</span>`
      }
      if (BAND.test(line)) return `<span class="band">${escape(line)}</span>`
      const hang = ITEM.exec(line)?.[0].length
      return hang ? `<span class="li" data-hang="${hang}">${escape(line)}</span>` : escape(line)
    })
    .join('\n')
}

// An entry of the log, as its number, time and author over what it says.
export function entryLine({ log }: Sample, seq: number): string {
  const entry = log[seq - 1]
  if (!entry) throw new Error(`The sample has no entry #${seq}`)
  const time = entry.at.slice(11, 16)
  return `<span class="entry-by">#${seq} <time datetime="${time}">${time}</time> ${escape(entry.author)}</span> ${escape(entry.body ?? '')}`
}

// A document's first few blocks, and the rest of it.
export function opening(text: string, blocks: number): [string, string] {
  const all = text.split('\n\n')
  return [all.slice(0, blocks).join('\n\n'), all.slice(blocks).join('\n\n')]
}
