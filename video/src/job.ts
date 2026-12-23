// The job the film shows: the one the landing page plays, done by the same made-up agents. The film
// plays all of it once, before the first frame, and then decides when each entry is seen.
import type { Entry } from '@mdplane/contract/core'
import { Crew } from '../../apps/site/src/crew.ts'
import { jobOf, type Work } from '../../apps/site/src/job.ts'
import { isEntry, type Session } from '../../apps/site/src/model.ts'
import type { Place } from '../../apps/site/src/reader/places.ts'

// The job's tasks by their numbers in it, each where it stands: six files of four, set out by hand in
// a wide hexagon that leaves the top left for words. They're added in this order. The nearest comes
// first in each, since a file's name starts from there.
const TASKS: Array<[number: string, place: Place]> = [
  ['6', [4, 4]],
  ['7', [3, 4]],
  ['8', [3, 3]],
  ['9', [4, 3]],

  ['1', [7, 1]],
  ['2', [6, 1]],
  ['3', [6, 0]],
  ['4', [7, 0]],

  ['12', [4, 7]],
  ['13', [3, 7]],
  ['14', [3, 6]],
  ['15', [4, 6]],

  ['16', [4, 1]],
  ['17', [3, 1]],
  ['18', [3, 0]],
  ['help', [4, 0]],

  ['19', [1, 7]],
  ['20', [0, 7]],
  ['21', [0, 6]],
  ['check', [1, 6]],

  ['22', [7, 4]],
  ['23', [6, 4]],
  ['24', [6, 3]],
  ['25', [7, 3]],
]
// Two of the files have only three tasks on the landing page.
const MORE: Record<string, Work> = {
  help: {
    path: 'docs/help.md',
    title: 'Link to the help from the checkout',
    needs: ['16'],
    late: false,
    steps: [],
    result: 'Under the gift card field.',
  },
  check: {
    path: 'data/reports.md',
    title: 'Check the totals against the bank',
    needs: ['20'],
    late: false,
    steps: [],
    result: 'They match, to the penny.',
  },
}

export const LEAD = 'lead@devbox'
// The question everything ends up waiting for, and who it's for.
export const ASKED = { task: 'Release the checkout', who: 'Jodie' }
// What someone changes the last answer to, long after it was given.
export const EDIT = { from: 'Yes.', to: 'No.' }

export type Job = {
  session: Session
  log: Entry[]
  places: ReadonlyMap<number, Place>
  asked: { task: number; at: number }
  // Who each task asks, by its number.
  people: ReadonlyMap<number, string>
  // The first task to be taken, and the agent that comes for it too late.
  first: number
  refused: string
  // An entry someone changed.
  edited: number
}

const whoIn = (body: string | null) => /^For ([^:]+):/.exec(body ?? '')?.[1] ?? ASKED.who

export async function playJob(): Promise<Job> {
  const { briefs, works: all } = jobOf()
  const works = new Map<string, Work>()
  for (const [number] of TASKS) {
    const work = all.get(number) ?? MORE[number]
    // Every one is there from the start, so no file grows while it's being looked at.
    if (work) works.set(number, { ...work, late: false })
  }
  const crew = new Crew({ briefs, works })
  await crew.plan()
  const log = crew.session(async () => undefined).log.filter(isEntry)
  const numbers = [...works.keys()]
  const added = log.filter(({ type }) => type === 'task')
  const places = new Map<number, Place>()
  for (const [i, { seq }] of added.entries()) {
    const place = TASKS.find(([number]) => number === numbers[i])?.[1]
    if (place) places.set(seq, place)
  }
  const asking = added.find(({ body }) => body?.startsWith(ASKED.task))
  if (!asking) throw new Error('The question is missing')
  let at = 0
  const entries = [...log]
  // Everyone else gets their answer at once. This one waits until there's nothing left to do.
  for (let waiting: Entry | null = null; ;) {
    // oxlint-disable-next-line no-await-in-loop -- one entry follows another
    let entry = await crew.next()
    if (!entry && waiting) {
      // oxlint-disable-next-line no-await-in-loop -- as above
      entry = await answer(crew, waiting)
      waiting = null
    }
    if (!entry) break
    entries.push(entry)
    if (entry.type !== 'stuck') continue
    if (entry.ref === asking.seq) {
      waiting = entry
      at = entry.seq
    } else {
      // oxlint-disable-next-line no-await-in-loop -- as above
      const said = await answer(crew, entry)
      if (said) entries.push(said)
    }
  }
  const claims = entries.filter(({ type }) => type === 'claim')
  // Late enough to be one of the last things said, with a tower of others on it.
  const edited = entries.slice(0, -6).findLast(({ type }) => type === 'answer')?.seq ?? 1
  return {
    session: crew.session(async () => undefined),
    log: entries,
    places,
    asked: { task: asking.seq, at },
    people: new Map(
      entries
        .filter(({ type }) => type === 'stuck')
        .map(({ ref, body }) => [ref ?? 0, whoIn(body)]),
    ),
    first: claims[0]?.ref ?? 0,
    refused:
      claims.map(({ author }) => author).findLast((name, i, names) => names.indexOf(name) === i) ??
      '',
    edited,
  }
}

const answer = (crew: Crew, { ref, body }: Entry) =>
  crew.answer({ seq: ref ?? 0 }, whoIn(body), EDIT.from)
