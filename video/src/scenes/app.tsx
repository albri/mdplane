// The reader the site ships, around the drawing it opens on. The film loads it at each beat. Its own
// drawing is hidden, because that one runs on the clock, and scenes/overview.tsx draws the same picture
// in its place.
import { useLayoutEffect, useRef } from 'react'
import { continueRender, delayRender } from 'remotion'
import { Reader } from '../../../apps/site/src/reader/reader.ts'
import type { Job } from '../job.ts'
import { mix, ramp, travel, useT } from '../motion.tsx'
import { APP, type Beat, whenOf } from '../script.ts'
import { W, X } from '../theme.ts'

// The reader is laid out as it is on a laptop, and enlarged to the film's width.
const SIZE = { width: 1160, height: 604 }
const SCALE = (W - 2 * X) / SIZE.width
const TOP = 176

const painted = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

const until = (job: Job, at: number) => {
  const when = whenOf(job)
  return job.log.filter(({ seq }) => when(seq) <= at + 0.01)
}

// Waits until the reader has drawn what it was given, and checked the history.
async function settled({ root }: Reader): Promise<void> {
  await painted()
  while (!root.querySelector('.standing-note')?.textContent?.includes('checked')) {
    // oxlint-disable-next-line no-await-in-loop -- it waits for one thing
    await painted()
  }
  await painted()
}

const stop = (animations: Animation[]) => {
  for (const animation of animations) animation.cancel()
}

// Puts the reader at a beat.
async function show(reader: Reader, job: Job, { at, view, thread }: Beat): Promise<void> {
  const { root } = reader
  reader.load({ ...job.session, log: until(job, at) })
  reader.setView(view)
  await settled(reader)
  if (thread) reader.open(job.asked.task)
  await painted()
  await painted()
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  stop(root.getAnimations({ subtree: true }))
}

// Gives it what was posted between two beats, as a live workspace does, and holds what that sets
// moving.
async function follow(reader: Reader, job: Job, from: Beat, to: Beat): Promise<Animation[]> {
  const { root } = reader
  for (const entry of until(job, to.at).slice(until(job, from.at).length)) reader.append(entry)
  await painted()
  const moves = root
    .getAnimations({ subtree: true })
    .filter((move) => !(move instanceof CSSAnimation || move instanceof CSSTransition))
  for (const move of moves) move.pause()
  await settled(reader)
  return moves
}

// Whatever comes in slides or fades in from when its beat began. Cards move as they do in the reader,
// which has already set them off, a little slower so that they can be followed.
function pose(
  root: HTMLElement,
  moves: Animation[],
  beat: Beat,
  was: Beat | undefined,
  since: number,
) {
  for (const move of moves) move.currentTime = since * 600
  const thread = root.querySelector<HTMLElement>('.thread')
  if (thread) {
    const k = was?.thread ? 1 : ramp(since, 0, 0.45)
    Object.assign(thread.style, {
      opacity: String(Math.min(1, k * 2)),
      translate: `${(1 - k) * 40}px 0`,
    })
  }
  const view = root.querySelector<HTMLElement>('.rd-view')
  if (view) view.style.opacity = String(was?.view === beat.view ? 1 : ramp(since, 0, 0.35))
}

function useReader(job: Job, t: number) {
  const root = useRef<HTMLDivElement>(null)
  const reader = useRef<Reader>(null)
  const moves = useRef<Animation[]>([])
  // Beats load one at a time, even when the studio skips between them.
  const queue = useRef(Promise.resolve())
  const index = Math.max(
    0,
    APP.beats.findLastIndex(({ at }) => at <= t),
  )
  const beat = APP.beats[index]
  const was = APP.beats[index - 1]
  const now = useRef(t)
  now.current = t
  const draw = () => {
    if (root.current && beat) pose(root.current, moves.current, beat, was, now.current - beat.at)
  }
  useLayoutEffect(() => {
    const element = root.current
    const frame = element?.parentElement
    if (!element || !frame || !beat) return
    const handle = delayRender(`Loading the reader at beat ${index}`)
    moves.current = []
    queue.current = queue.current
      .then(async () => {
        reader.current ??= new Reader(element)
        // It measures how far cards have to go, so it has to be its own size while it does.
        const { transform } = frame.style
        frame.style.transform = 'none'
        // Cards that were on their way out have gone.
        stop(element.getAnimations({ subtree: true }))
        await painted()
        if (was?.view === 'board' && beat.view === 'board') {
          await show(reader.current, job, was)
          moves.current = await follow(reader.current, job, was, beat)
        } else {
          await show(reader.current, job, beat)
        }
        frame.style.transform = transform
        draw()
      })
      .finally(() => continueRender(handle))
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a beat is all that loads the reader
  }, [index])
  useLayoutEffect(draw)
  return root
}

function Pointer({ t }: { t: number }) {
  let [x, y] = [900, 700]
  let press = 0
  for (const { at, x: toX, y: toY, click } of APP.pointer) {
    const k = ramp(t, at, 0.8, travel)
    ;[x, y] = [mix(x, toX, k), mix(y, toY, k)]
    press = Math.max(press, ramp(t, click - 0.1, 0.1) - ramp(t, click, 0.2))
  }
  const first = APP.pointer[0]?.at ?? 0
  const last = APP.pointer.at(-1)?.click ?? 0
  return (
    <svg
      width={40}
      height={40}
      viewBox="0 0 26 26"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        opacity: ramp(t, first, 0.3) - ramp(t, last + 0.6, 0.4),
        transform: `scale(${1 - press * 0.16})`,
        transformOrigin: '6px 5px',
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

export function App({ job }: { job: Job }) {
  const t = useT()
  const root = useReader(job, t)
  return (
    <>
      <div
        className="film-app"
        style={{
          position: 'absolute',
          left: X,
          top: TOP,
          ...SIZE,
          opacity: ramp(t, APP.enter, 0.7) - ramp(t, APP.exit, 0.5, travel),
          transform: `scale(${SCALE})`,
          transformOrigin: '0 0',
        }}
      >
        <div ref={root} style={{ height: SIZE.height }} />
      </div>
      <Pointer t={t} />
    </>
  )
}
