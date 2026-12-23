// When everything in the film happens, in seconds, and where the camera is. storyboard.md says why.
import { UNIT } from '../../apps/site/src/iso.ts'
import type { Spot } from '../../apps/site/src/reader/solid.ts'
import { type Script, spotOf, type View } from './overview.ts'
import { type Job, LEAD } from './job.ts'
import type { Camera } from './iso.tsx'
import { mix, ramp, travel } from './motion.tsx'
import type { SoundName } from './synth.ts'

export const DURATION = 91

// ---------- the camera ----------

// The first file, which the logo opens into, and an empty part of the ground for the log.
export const FIRST = spotOf([3.5, 3.5])
export const LOG: Spot = [-13.9, -13.9]

// When the camera is close to one file.
export const NEAR = { from: 22.6, until: 33.6 }

const LOGO: View = { look: FIRST, scale: 20, on: [670, 590], turn: 0 }
const HERO: View = { look: FIRST, scale: 38, on: [1372, 540], turn: 0 }
const WIDE: View = { look: FIRST, scale: 24, on: [930, 610], turn: 0 }
const CLOSE: View = { look: spotOf([3.4, 3.4]), scale: 62, on: [1090, 660], turn: 0 }
const READER: View = { look: spotOf([3.6, 3.5]), scale: 18, on: [1110, 640], turn: 0 }
// The thread takes the right of the reader, so what's left of the drawing moves over.
const THREAD: View = { look: spotOf([6.5, 1.5]), scale: 18, on: [620, 640], turn: 0 }
const TOWER: View = { look: LOG, scale: 44, on: [1330, 600], turn: 0 }
const END: View = { look: LOG, scale: 20, on: [670, 590], turn: 0 }

const SHOTS: Array<[at: number, dur: number, to: View]> = [
  [1.5, 1.7, HERO],
  [8.9, 1.4, WIDE],
  [NEAR.from, 1.3, CLOSE],
  [NEAR.until, 1.5, WIDE],
  [35.4, 7, { ...WIDE, turn: 1 }],
  // The same view, counted from nothing again.
  [43, 0.001, WIDE],
  [46.6, 1.2, READER],
  [50.4, 0.8, THREAD],
  // While the board covers it, so it's in place when it shows again.
  [62, 0.001, WIDE],
  [75.4, 1.6, TOWER],
  [86.4, 1.7, END],
]

export function viewAt(t: number): View {
  let view = LOGO
  for (const [at, dur, to] of SHOTS) {
    const k = ramp(t, at, dur, travel)
    if (k === 0) continue
    const between = (a: Spot, b: Spot): Spot => [mix(a[0], b[0], k), mix(a[1], b[1], k)]
    view = {
      look: between(view.look, to.look),
      // By as much again each moment, so it never seems to speed up as it comes closer.
      scale: view.scale * (to.scale / view.scale) ** k,
      on: between(view.on, to.on),
      turn: mix(view.turn, to.turn, k),
    }
  }
  // It steps back as it goes round, to keep its corners clear of the words.
  const back = Math.sin(Math.PI * view.turn)
  const { scale, on } = view
  return { ...view, scale: scale * (1 - 0.16 * back), on: [on[0], on[1] + 26 * back] }
}

// The same view for the site's other drawings, with the spot it looks at in the middle.
export function sheetAt(t: number): Camera {
  const { scale, on } = viewAt(t)
  return { x: on[0], y: on[1], scale: scale / UNIT }
}

// ---------- the log ----------

export const PLAN = { first: 5.2, rest: 11.6, file: 0.8, task: 0.13 }
// When the logo has finished opening out.
export const OPENED = 3.2
export const LINK = 17.4
export const CLAIM = { at: 18.6, apart: 0.45 }
export const REFUSED = { at: 24.9, leaves: 26.5 }
export const ANSWERED = 55.4
export const DONE = 73

// ---------- the reader ----------

export type Beat = { at: number; view: 'overview' | 'board' | 'messages'; thread?: boolean }

// When a card moves on the board.
const MOVES = [62.5, 63.7] as const

export const APP: {
  enter: number
  board: number
  exit: number
  beats: Beat[]
  pointer: Array<{ at: number; x: number; y: number; click: number }>
} = {
  enter: 47,
  board: 61,
  exit: 68,
  beats: [
    { at: 46, view: 'overview' },
    { at: 50.3, view: 'overview', thread: true },
    { at: ANSWERED, view: 'overview', thread: true },
    { at: 56.2, view: 'overview', thread: true },
    { at: 57, view: 'overview', thread: true },
    { at: 57.8, view: 'overview', thread: true },
    { at: 58.5, view: 'overview', thread: true },
    { at: 61, view: 'board' },
    { at: MOVES[0], view: 'board' },
    { at: MOVES[1], view: 'board' },
    { at: 65, view: 'messages' },
  ],
  // Where the pointer goes, in the frame, and when it presses.
  pointer: [
    { at: 49, x: 1606, y: 618, click: 50.2 },
    { at: 54, x: 1684, y: 976, click: 55.2 },
    { at: 59.8, x: 676, y: 222, click: 60.9 },
    { at: 64, x: 876, y: 222, click: 64.9 },
  ],
}

// ---------- the history ----------

export const HISTORY = {
  entries: 77,
  apart: 0.22,
  // When an old answer is changed, and when it's pulled out from under what came after it.
  edit: 82,
  falls: 82.5,
  // The frames of the fall in which something lands hard.
  lands: [18, 32, 42, 51, 61, 77, 133],
  back: 85.7,
  fold: 86.4,
}

// When the logo's name comes back.
export const NAME = 88

// The entries that something on screen waits for, and when each is seen. Those between two of them
// are spread evenly.
function keyed(job: Job): Array<[seq: number, at: number]> {
  const { log, asked } = job
  const claims = log.filter(({ type }) => type === 'claim')
  const mine = log.filter(({ ref, type }) => ref === claims[0]?.ref && type !== 'claim')
  const [first, second, done] = mine.map(({ seq }) => seq)
  const answered = log.find(({ type, ref }) => type === 'answer' && ref === asked.task)?.seq ?? 0
  if (!first || !second || !done) throw new Error('The first claim comes to nothing')
  return [
    [first - 1, 28.6],
    [first, 29.4],
    [second - 1, 30.6],
    [second, 31.4],
    [done, 32.6],
    // The rest wait until the camera has pulled back, or they'd fall past the words.
    [done + 1, 34.3],
    [asked.at - 1, 42],
    [asked.at, 42.1],
    [answered - 1, 45],
    [answered, ANSWERED],
    [answered + 1, 56.2],
    [answered + 2, 57],
    [answered + 3, 57.8],
    [answered + 4, 58.5],
    // The next task is taken and gets its first step while the board is up.
    [answered + 5, MOVES[0]],
    [answered + 6, MOVES[1]],
    [answered + 7, 69.8],
    [log.length, DONE],
  ]
}

export function whenOf(job: Job): (seq: number) => number {
  const at = new Map<number, number>()
  const files: string[] = []
  let inFile = 0
  let claims = 0
  for (const { seq, type, path } of job.log) {
    if (type === 'write') at.set(seq, 0)
    else if (type === 'task') {
      if (files.at(-1) !== path) {
        files.push(path)
        inFile = 0
      }
      const file = files.length - 1
      at.set(
        seq,
        file === 0
          ? PLAN.first + inFile * 0.4
          : PLAN.rest + (file - 1) * PLAN.file + inFile * PLAN.task,
      )
      inFile += 1
    } else if (type === 'claim' && claims === seq - job.places.size - 7) {
      // The first few in a row, before any of them gets anywhere.
      at.set(seq, CLAIM.at + claims * CLAIM.apart)
      claims += 1
    } else break
  }
  let last: readonly [number, number] = [at.size, 28]
  for (const [seq, time] of keyed(job)) {
    for (let next = last[0] + 1; next <= seq; next++) {
      at.set(next, mix(last[1], time, (next - last[0]) / (seq - last[0])))
    }
    last = [seq, time]
  }
  return (seq) => at.get(seq) ?? Infinity
}

// ---------- who else is there ----------

// Everyone in the order they first post, which is what gives an agent its colour and its note.
const orderOf = ({ log }: Job): string[] => [
  ...new Set(log.filter(({ type }) => type !== 'write').map(({ author }) => author)),
]

// Where the link ends, which is where agents come from.
export const LINK_END: Spot = [860, 330]

export function scriptOf(job: Job): Script {
  const { log } = job
  const when = whenOf(job)
  const tasks = log.filter(({ type }) => type === 'task')
  const claims = log.filter(({ type, seq }) => type === 'claim' && when(seq) < 22)
  const { first: taken, refused } = job
  const order = orderOf(job)
  const worker = (name: string, task: number, doing: 'working' | 'idle') => ({
    name,
    colour: order.indexOf(name),
    task,
    doing,
  })
  // The lead goes from file to file as it plans them.
  const files = [...new Set(tasks.map(({ path }) => path))].map((path) =>
    tasks.filter((task) => task.path === path),
  )
  const visits = files.map((file, i) => ({
    from: i === 0 ? PLAN.first - 0.1 : when(file[0]?.seq ?? 0) - 0.2,
    task: file.at(-1)?.seq ?? 0,
  }))
  return {
    plate: { at: FIRST, from: OPENED, until: PLAN.rest + 0.6 },
    when,
    view: viewAt,
    // Close up, the other files step back, as they do when the reader shows only one.
    shown: (t) =>
      t > NEAR.from && t < NEAR.until ? (files[0]?.map(({ seq }) => seq) ?? null) : null,
    current: (t) => (t > 50.2 && t < 60.9 ? job.asked.task : null),
    extras: [
      ...visits.map(({ from, task }, i) => ({
        from,
        until: visits[i + 1]?.from ?? 22,
        worker: worker(LEAD, task, 'working'),
      })),
      { from: REFUSED.at, until: REFUSED.leaves, worker: worker(refused, taken, 'idle') },
      { from: REFUSED.leaves, until: 60, worker: worker(refused, taken + 1, 'idle') },
    ],
    flights: new Map([
      ...claims.map(({ seq, author }): [string, { at: number; spot: Spot; arc: number }] => [
        author,
        { at: when(seq), spot: LINK_END, arc: 1.5 },
      ]),
      [refused, { at: REFUSED.at, spot: [-60, 900], arc: 3 }],
    ]),
  }
}

// ---------- the sounds ----------

export type Cue = { name: SoundName; at: number; level: number }

// What's heard of the log: each agent's own note, when it takes a task and when it finishes one, and
// a knock for each block. Quieter where it all goes by at once.
export function cuesOf(job: Job): Cue[] {
  const when = whenOf(job)
  const order = orderOf(job)
  const cues: Cue[] = []
  for (const { seq, type, author } of job.log) {
    const [at, n] = [when(seq), order.indexOf(author)]
    const level = at > 33 && at < 44 ? 0.4 : at > 44 && at < 69 ? 0.7 : 0.8
    if (type === 'task') cues.push({ name: 'slab', at: at + 0.1, level: 0.45 })
    else if (type === 'claim') cues.push({ name: `claim-${n}`, at: at + 0.45, level })
    else if (type === 'step') cues.push({ name: 'slab', at: at + 0.35, level })
    else if (type === 'response') cues.push({ name: `done-${n}`, at: at + 0.35, level })
    else if (type === 'stuck') cues.push({ name: 'asks', at, level: 0.8 })
  }
  return cues
}
