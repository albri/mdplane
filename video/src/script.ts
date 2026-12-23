// When everything in the film happens, in seconds, and where the camera is. storyboard.md says why.
import { UNIT } from '../../apps/site/src/iso.ts'
import type { Spot } from '../../apps/site/src/reader/solid.ts'
import { type Script, spotOf, type View } from './overview.ts'
import { type Job, LEAD } from './job.ts'
import type { Camera } from './iso.tsx'
import { mix, ramp, travel } from './motion.tsx'
import type { SoundName } from './synth.ts'

export const DURATION = 95

// ---------- the camera ----------

// The first file, which the logo opens into, and empty parts of the ground for the site's own
// pictures and for the log. The pictures are straight down from it, as they'd be on a page, and far
// enough apart that no two are in the frame together.
export const FIRST = spotOf([3.5, 3.5])
const below = (far: number): Spot => [FIRST[0] + far, FIRST[1] + far]
export const GLASS = below(37)
export const RACE = below(55.5)
export const LOG: Spot = [-13.9, -13.9]

export const RAISED = 100
const LOGO: View = { look: FIRST, scale: 20, on: [670, 590], turn: 0 }
const HERO: View = { look: FIRST, scale: 38, on: [1372, 540], turn: 0 }
// With room for the workspace around the first file, then around them all.
const ONE: View = { look: [18.05, 14.25], scale: 30, on: [1180, 600], turn: 0 }
const SPACE: View = { look: [18.2, 13.95], scale: 18, on: [1100, 620], turn: 0 }
const TIERS: View = { look: GLASS, scale: 40, on: [957, 600], turn: 0 }
const TASKS: View = { look: RACE, scale: 66, on: [1060, 640], turn: 0 }
const WIDE: View = { look: FIRST, scale: 24, on: [930, 610], turn: 0 }
const READER: View = { look: spotOf([3.6, 3.5]), scale: 18, on: [1110, 640], turn: 0 }
// The thread takes the right of the reader, so what's left of the drawing moves over.
const THREAD: View = { look: spotOf([6.5, 1.5]), scale: 18, on: [620, 640], turn: 0 }
const TOWER: View = { look: LOG, scale: 44, on: [1330, 600], turn: 0 }
// Higher than it opened, so that it's in the middle together with the prompt under it.
const END: View = { look: LOG, scale: 20, on: [670, 590 - RAISED], turn: 0 }

const SHOTS: Array<[at: number, dur: number, to: View]> = [
  [1.5, 1.7, HERO],
  [8.6, 1.4, ONE],
  [11.2, 1.6, SPACE],
  [20.8, 1.4, TIERS],
  [28.8, 1.4, TASKS],
  [40.1, 1.6, WIDE],
  [42.2, 4.6, { ...WIDE, turn: 1 }],
  // The same view, counted from nothing again.
  [46.9, 0.001, WIDE],
  [51.6, 1.2, READER],
  [55.4, 0.8, THREAD],
  // While the board covers it, so it's in place when it shows again.
  [66, 0.001, WIDE],
  [76.6, 1.6, TOWER],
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

export const PLAN = { first: 5.2, rest: 12, file: 0.55, task: 0.1 }
// When the logo has finished opening out.
export const OPENED = 3.2
export const LINK = 16
export const CLAIM = { at: 17.2, apart: 0.4 }
export const ANSWERED = 59.6
export const DONE = 75.2

// ---------- the site's own pictures ----------

// The workspace's edges on the ground, from the middle of the first file: around that one, then around
// them all. There's room at the front for its name.
export const WORKSPACE = {
  at: 9.6,
  grows: 11.2,
  takes: 1.6,
  exit: 22.4,
  one: { left: -6.6, back: -6.6, right: 10.4, front: 10.6 },
  all: { left: -20.4, back: -20.4, right: 24.8, front: 24.6 },
}
// When each comes into the frame, starts and has left.
export const LINKS = { enter: 20.6, at: 22.7, exit: 41.8 }
// There's a pause before one of the agents goes quiet.
export const RACING = { enter: 28.6, at: 30.2, pause: 1.3, exit: 41.6 }

// ---------- the reader ----------

export type Beat = { at: number; view: 'overview' | 'board' | 'messages'; thread?: boolean }

// When a card moves on the board.
const MOVES = [66.5, 67.7] as const

export const APP: {
  enter: number
  board: number
  exit: number
  beats: Beat[]
  pointer: Array<{ at: number; x: number; y: number; click: number }>
} = {
  enter: 52,
  board: 65,
  exit: 72,
  beats: [
    { at: 51, view: 'overview' },
    { at: 55.3, view: 'overview', thread: true },
    { at: ANSWERED, view: 'overview', thread: true },
    { at: 60.4, view: 'overview', thread: true },
    { at: 61.2, view: 'overview', thread: true },
    { at: 62, view: 'overview', thread: true },
    { at: 62.7, view: 'overview', thread: true },
    { at: 65, view: 'board' },
    { at: MOVES[0], view: 'board' },
    { at: MOVES[1], view: 'board' },
    { at: 69, view: 'messages' },
  ],
  // Where the pointer goes, in the frame, and when it presses.
  pointer: [
    { at: 54, x: 1606, y: 618, click: 55.2 },
    { at: 58.2, x: 1684, y: 976, click: 59.4 },
    { at: 63.8, x: 676, y: 222, click: 64.9 },
    { at: 68, x: 876, y: 222, click: 68.9 },
  ],
}

// ---------- the history ----------

export const HISTORY = {
  entries: 78.2,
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
  const answered = log.find(({ type, ref }) => type === 'answer' && ref === asked.task)?.seq ?? 0
  return [
    [asked.at - 1, 47],
    [asked.at, 47.1],
    [answered - 1, 50],
    [answered, ANSWERED],
    [answered + 1, 60.4],
    [answered + 2, 61.2],
    [answered + 3, 62],
    [answered + 4, 62.7],
    // The next task is taken and gets its first step while the board is up.
    [answered + 5, MOVES[0]],
    [answered + 6, MOVES[1]],
    [answered + 7, 73.2],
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
  let last: readonly [number, number] = [at.size, 41]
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
  const claims = log.filter(({ type, seq }) => type === 'claim' && when(seq) < 20)
  const order = orderOf(job)
  const worker = (name: string, task: number) => ({
    name,
    colour: order.indexOf(name),
    task,
    doing: 'working' as const,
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
    current: (t) => (t > 55.2 && t < 64.9 ? job.asked.task : null),
    extras: visits.map(({ from, task }, i) => ({
      from,
      until: visits[i + 1]?.from ?? 19.8,
      worker: worker(LEAD, task),
    })),
    flights: new Map(
      claims.map(({ seq, author }): [string, { at: number; spot: Spot; arc: number }] => [
        author,
        { at: when(seq), spot: LINK_END, arc: 1.5 },
      ]),
    ),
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
    const level = at > 40 && at < 48 ? 0.4 : at > 48 && at < 72 ? 0.7 : 0.8
    if (type === 'task') cues.push({ name: 'slab', at: at + 0.1, level: 0.45 })
    else if (type === 'claim') cues.push({ name: `claim-${n}`, at: at + 0.45, level })
    else if (type === 'step') cues.push({ name: 'slab', at: at + 0.35, level })
    else if (type === 'response') cues.push({ name: `done-${n}`, at: at + 0.35, level })
    else if (type === 'stuck') cues.push({ name: 'asks', at, level: 0.8 })
  }
  return cues
}
