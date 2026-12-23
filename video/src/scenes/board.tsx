// The app itself: the reader the site ships, showing the sample session. The film loads it at each
// beat, then moves its cards by the frame, the way the reader moves them by the clock.
import { type CSSProperties, useLayoutEffect, useRef } from 'react'
import { continueRender, delayRender } from 'remotion'
import { Reader } from '../../../apps/site/src/reader/reader.ts'
import type { Sample } from '../../../apps/site/src/sample.ts'
import { arrive, mix, ramp, Statement, travel, useT } from '../motion.tsx'
import { Sound } from '../sound.tsx'
import { H, W, X } from '../theme.ts'

// The reader is laid out as it is on a laptop, and enlarged to the film's width.
const SIZE = { width: 1160, height: 584 }
const SCALE = (W - 2 * X) / SIZE.width
const TOP = 186

const ENTER = 48.6
const EXIT = 72.6

// What the reader shows from each beat on: the first `entries` of the session, the thread that's
// open, and the view.
type Beat = { at: number; entries: number; thread?: number; messages?: true }
const BEATS: Beat[] = [
  { at: 0, entries: 14 },
  { at: 50.6, entries: 15 },
  { at: 52.6, entries: 16 },
  { at: 54.6, entries: 17 },
  { at: 56.4, entries: 18 },
  { at: 58.4, entries: 19 },
  { at: 63.2, entries: 19, thread: 4 },
  { at: 67.8, entries: 19 },
  { at: 69, entries: 19, messages: true },
]

const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

// What the film sets on the reader's elements. The reader uses an element again for another task, so
// each beat starts by clearing them.
const POSED = ['transform', 'visibility', 'background-color', 'opacity', 'translate']

// Puts the reader at a beat, and waits until it has drawn it and checked the history.
async function show(reader: Reader, session: Sample, beat: Beat): Promise<void> {
  const { root } = reader
  for (const element of root.querySelectorAll<HTMLElement>('.card, .thread')) {
    for (const property of POSED) element.style.removeProperty(property)
  }
  reader.load({ ...session, log: session.log.slice(0, beat.entries) })
  await painted()
  while (!root.querySelector('.standing-note')?.textContent?.includes('checked')) {
    // oxlint-disable-next-line no-await-in-loop -- it waits for one thing
    await painted()
  }
  if (beat.messages) root.querySelector<HTMLElement>('.tabs [data-view="messages"]')?.click()
  if (beat.thread) root.querySelector<HTMLElement>(`.card[data-task="${beat.thread}"]`)?.click()
  await painted()
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  for (const animation of root.getAnimations({ subtree: true })) animation.cancel()
}

// ---------- the cards ----------

type Place = { x: number; y: number; width: number; column: Element | null }
type Move = { card: HTMLElement; copy: HTMLElement | null; x: number; y: number }

// Where each card is, in the reader's own pixels.
function places(root: HTMLElement): Map<string, Place> {
  const frame = root.getBoundingClientRect()
  return new Map(
    [...root.querySelectorAll<HTMLElement>('.card')].map((card) => {
      const box = card.getBoundingClientRect()
      return [
        card.dataset.task ?? '',
        {
          x: (box.left - frame.left) / SCALE,
          y: (box.top - frame.top) / SCALE,
          width: box.width / SCALE,
          column: card.closest('.col'),
        },
      ]
    }),
  )
}

// A column clips its cards, so one that changes column crosses as a copy over the top of them.
function movesFrom(before: Map<string, Place>, root: HTMLElement, over: HTMLElement): Move[] {
  over.replaceChildren()
  const after = places(root)
  return [...root.querySelectorAll<HTMLElement>('.card')].flatMap((card): Move[] => {
    const was = before.get(card.dataset.task ?? '')
    const is = after.get(card.dataset.task ?? '')
    if (!was || !is) return []
    const [x, y] = [was.x - is.x, was.y - is.y]
    if (Math.abs(x) < 1) return Math.abs(y) < 1 ? [] : [{ card, copy: null, x, y }]
    const copy = card.cloneNode(true)
    if (!(copy instanceof HTMLElement)) return []
    copy.classList.add('is-crossing')
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${is.x}px`,
      top: `${is.y}px`,
      width: `${is.width}px`,
    })
    over.append(copy)
    return [{ card, copy, x, y }]
  })
}

function pose(root: HTMLElement, moves: Move[], beat: Beat, posted: number | null, since: number) {
  for (const { card, copy, x, y } of moves) {
    const k = 1 - arrive(Math.min(1, since / (copy ? 0.9 : 0.45)))
    const moving = copy ?? card
    moving.style.transform = `translate(${x * k}px, ${y * k}px)`
    if (copy) {
      copy.style.display = k > 0 ? '' : 'none'
      card.style.visibility = k > 0 ? 'hidden' : ''
    }
  }
  // The card of the task that was just posted on, in its column's colour.
  const card = root.querySelector<HTMLElement>(`.card[data-task="${posted}"]`)
  if (card) {
    const tint = 22 * (1 - Math.min(1, since / 1.8))
    card.style.backgroundColor = `color-mix(in srgb, var(--dot) ${tint}%, var(--page))`
    if (moves.every((move) => move.card !== card)) card.style.opacity = String(ramp(since, 0, 0.4))
  }
  const thread = root.querySelector<HTMLElement>('.thread')
  if (thread && beat.thread) {
    const k = ramp(since, 0, 0.45)
    Object.assign(thread.style, {
      opacity: String(ramp(since, 0, 0.15)),
      translate: `${(1 - k) * 40}px 0`,
    })
  }
}

function useReader(session: Sample, t: number) {
  const root = useRef<HTMLDivElement>(null)
  const over = useRef<HTMLDivElement>(null)
  const reader = useRef<Reader>(null)
  const moves = useRef<Move[]>([])
  // Beats load one at a time, even when the studio skips between them.
  const queue = useRef(Promise.resolve())
  const index = BEATS.findLastIndex((beat) => beat.at <= t)
  const beat = BEATS[index]
  const before = BEATS[index - 1]
  const added =
    beat && before && beat.entries > before.entries ? session.log[beat.entries - 1] : null
  // A task's own entry brings its card in; any other is about the task it refers to.
  const posted = added ? (added.ref ?? added.seq) : null
  const now = useRef(t)
  now.current = t

  const draw = () => {
    if (root.current && beat) pose(root.current, moves.current, beat, posted, now.current - beat.at)
  }
  useLayoutEffect(() => {
    const [element, top] = [root.current, over.current]
    if (!element || !top || !beat) return
    const handle = delayRender(`Loading the reader at beat ${index}`)
    queue.current = queue.current
      .then(async () => {
        reader.current ??= new Reader(element)
        let was = new Map<string, Place>()
        if (before && added) {
          await show(reader.current, session, before)
          was = places(element)
        }
        await show(reader.current, session, beat)
        moves.current = movesFrom(was, element, top)
        draw()
      })
      .finally(() => continueRender(handle))
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a beat is all that loads the reader
  }, [index])
  useLayoutEffect(draw)
  return { root, over }
}

// ---------- the pointer ----------

// Where it's on its way to, in the reader's pixels, and when it clicks.
const POINTER: Array<[at: number, x: number, y: number, click?: number]> = [
  [62.1, 1010, 150, 63.1],
  [66.8, 1131, 30, 67.7],
  [68.1, 372, 27, 68.9],
]

function Pointer({ t }: { t: number }) {
  let [x, y] = [840, 640]
  let press = 0
  for (const [at, toX, toY, click = Infinity] of POINTER) {
    const k = ramp(t, at, 0.8, travel)
    ;[x, y] = [mix(x, toX, k), mix(y, toY, k)]
    press = Math.max(press, ramp(t, click - 0.1, 0.1) - ramp(t, click, 0.2))
  }
  return (
    <svg
      width={26}
      height={26}
      viewBox="0 0 26 26"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        zIndex: 50,
        opacity: ramp(t, 62.1, 0.3) - ramp(t, 70, 0.4),
        transform: `scale(${1 - press * 0.16})`,
        transformOrigin: '4px 3px',
      }}
    >
      <path
        d="M4 3l0 17 4.6-4.2 3 6.8 3.2-1.4-3-6.7 6.3-.5z"
        fill="#0b1222"
        stroke="#ffffff"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  )
}

// ---------- what it sounds like ----------

// Each beat that adds an entry sounds like its agent: taking a task, finishing one, or posting.
function Sounds({ session }: { session: Sample }) {
  const agents = [...new Set(session.log.flatMap((e) => (e.type === 'write' ? [] : [e.author])))]
  return (
    <>
      <Sound name="move" at={ENTER - 0.4} />
      {BEATS.slice(1).map(({ at, entries }, i) => {
        const entry = session.log[entries - 1]
        if (!entry || entries === BEATS[i]?.entries) return null
        const order = agents.indexOf(entry.author)
        // A card that changes column is heard as it gets there.
        if (entry.type === 'claim') return <Sound key={at} name={`claim-${order}`} at={at + 0.3} />
        if (entry.type === 'response')
          return <Sound key={at} name={`done-${order}`} at={at + 0.3} />
        return <Sound key={at} name={`agent-${order}`} at={at + 0.05} />
      })}
      {POINTER.map(([at, , , click]) =>
        click === undefined ? null : <Sound key={at} name="press" at={click - 0.02} />,
      )}
    </>
  )
}

export function Board({ session }: { session: Sample }) {
  const t = useT()
  const { root, over } = useReader(session, t)
  const up = ramp(t, ENTER, 0.9) - ramp(t, EXIT, 0.6, travel)
  const frame: CSSProperties = {
    position: 'absolute',
    left: X,
    top: TOP,
    ...SIZE,
    transform: `translateY(${(1 - up) * (H - TOP + 40)}px) scale(${SCALE})`,
    transformOrigin: '0 0',
  }
  return (
    <>
      <Sounds session={session} />
      <Statement text="You follow the work on a live board." at={47.4} exit={60.8} />
      <Statement
        text="Open a task for its thread, or read it all as messages."
        at={61.2}
        exit={72.4}
      />
      <div style={frame}>
        <div
          ref={root}
          style={{
            height: SIZE.height,
            borderRadius: 12,
            boxShadow: '0 32px 64px -32px #06103f99',
          }}
        />
        <div ref={over} style={{ position: 'absolute', inset: 0 }} />
        <Pointer t={t} />
      </div>
    </>
  )
}
