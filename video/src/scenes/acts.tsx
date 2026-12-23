// The landing page's own pictures, on the ground beside the job. They're the plays the page runs
// (apps/site/src/play.ts), and here they run on the film's frames.
import { type CSSProperties, type ReactNode, useLayoutEffect, useRef } from 'react'
import { useCurrentFrame } from 'remotion'
import { race } from '../../../apps/site/src/claims-demo.ts'
import { figures } from '../../../apps/site/src/figures.ts'
import { place, shape, type Spot, UNIT } from '../../../apps/site/src/iso.ts'
import { type Link, trial } from '../../../apps/site/src/links-demo.ts'
import { over, type Play } from '../../../apps/site/src/play.ts'
import { Lying, Sheet } from '../iso.tsx'
import { fade, mix, ramp, travel, useT } from '../motion.tsx'
import { FIRST, GLASS, LINKS, RACE, RACING, sheetAt, viewAt, WORKSPACE } from '../script.ts'
import { FPS, MONO, SANS } from '../theme.ts'

type Act = (picture: SVGSVGElement) => Play

// Plays up to any frame. Going back means starting again.
class Reel {
  private readonly holder: SVGGElement
  private readonly figure: string
  private readonly act: Act
  private play: Play
  private frame = 0

  constructor(holder: SVGGElement, figure: string, act: Act) {
    this.holder = holder
    this.figure = figure
    this.act = act
    this.play = this.begin()
  }

  private begin(): Play {
    this.holder.innerHTML = this.figure
    const picture = this.holder.querySelector('svg')
    if (!picture) throw new Error('No picture to play')
    // As large as its own units, so that it's to scale with the ground. The style stops the site's own
    // from making it as wide as the frame.
    const { x, y, width, height } = picture.viewBox.baseVal
    for (const [name, n] of Object.entries({ x, y, width, height })) {
      picture.setAttribute(name, String(n))
    }
    Object.assign(picture.style, { width: `${width}px`, height: `${height}px` })
    this.frame = 0
    const play = this.act(picture)
    play.next(0)
    return play
  }

  draw(frame: number): void {
    if (frame < this.frame) this.play = this.begin()
    for (; this.frame < frame; this.frame++) this.play.next(1000 / FPS)
  }
}

function Acted({ name, act, from }: { name: string; act: Act; from: number }) {
  const frame = useCurrentFrame()
  const holder = useRef<SVGGElement>(null)
  const reel = useRef<Reel>(null)
  useLayoutEffect(() => {
    if (!holder.current) return
    reel.current ??= new Reel(holder.current, figures[name] ?? '', act)
    reel.current.draw(Math.max(0, frame - Math.round(from * FPS)))
  })
  return <g ref={holder} />
}

// Puts something at a spot on the overview's ground, wherever the camera is. That ground is a quarter
// turn from the site's other drawings: its x runs along their y.
const Ground = ({ at: [x, y], children }: { at: Spot; children: ReactNode }) => {
  const [u, v] = viewAt(useT()).look
  return <Moved by={[v - y, x - u]}>{children}</Moved>
}
const Moved = ({ by, children }: { by: Spot; children: ReactNode }) => (
  <g transform={`translate(${place(by).join(' ')})`}>{children}</g>
)

const NAME: CSSProperties = {
  fontFamily: SANS,
  fontWeight: 650,
  fontSize: 46,
  letterSpacing: '-0.02em',
}
const PATH: CSSProperties = { fontFamily: MONO, fontWeight: 400, fontSize: 32 }

// The same file under each kind of link, side by side.
const TIERS: Array<[link: Link, name: string, path: string]> = [
  ['read', 'Read', '/r/'],
  ['append', 'Append', '/a/'],
  ['write', 'Write', '/w/'],
]
const acts: Record<Link, Act> = {
  read: (picture) => trial(picture, 'read'),
  append: (picture) => trial(picture, 'append'),
  write: (picture) => trial(picture, 'write'),
}
// How far apart they are on the ground, which puts them level on screen.
const APART = 8.45
// The middle of one of them, from its own origin.
const MIDDLE: Spot = [3.2, 2.8]

export function Links() {
  const t = useT()
  if (t < LINKS.enter || t > LINKS.exit) return null
  return (
    <div className="on-band">
      <Sheet camera={sheetAt(t)}>
        <Ground at={GLASS}>
          {TIERS.map(([link, name, path], i) => {
            const along = (i - 1) * APART
            return (
              <Moved key={link} by={[along - MIDDLE[0], along - MIDDLE[1]]}>
                <Acted name={`tier-${link}`} act={acts[link]} from={LINKS.at} />
                <text x={-1.04 * UNIT} y={6.4 * UNIT} fill="#ffffff" style={NAME}>
                  {name}
                  <tspan dx={16} fill="#dde5ff" style={PATH}>
                    {path}
                  </tspan>
                </text>
              </Moved>
            )
          })}
        </Ground>
      </Sheet>
    </div>
  )
}

// Two agents go for the same task. One of them goes quiet, and another takes its place.
const racing: Act = (picture) => {
  const agents = race(picture, () => {})
  return (function* () {
    yield* agents.begin()
    yield* over(RACING.pause * 1000)
    yield* agents.quiet()
    yield* over(300)
    yield* agents.send()
  })()
}

export function Race() {
  const t = useT()
  if (t < RACING.enter || t > RACING.exit) return null
  return (
    <div className="on-band">
      <Sheet camera={sheetAt(t)}>
        <Ground at={RACE}>
          <Moved by={[-2.55, -3.15]}>
            <Acted name="claims" act={racing} from={RACING.at} />
          </Moved>
        </Ground>
      </Sheet>
    </div>
  )
}

// The workspace around the job: one file at first, and more as the work grows.
export function Workspace() {
  const t = useT()
  if (t < WORKSPACE.at || t > WORKSPACE.exit) return null
  const grown = ramp(t, WORKSPACE.grows, WORKSPACE.takes, travel)
  const edge = (side: 'left' | 'back' | 'right' | 'front') =>
    mix(WORKSPACE.one[side], WORKSPACE.all[side], grown)
  const [left, back, right, front] = [edge('left'), edge('back'), edge('right'), edge('front')]
  const camera = sheetAt(t)
  const round = 2 * (right - left + front - back) * UNIT * 1.12
  return (
    <Sheet camera={camera}>
      <Ground at={FIRST}>
        <path
          d={shape([left, front], [left, back], [right, back], [right, front])}
          fill="none"
          stroke="#ffffff"
          strokeWidth={3 / camera.scale}
          strokeLinejoin="round"
          strokeDasharray={round}
          strokeDashoffset={round * (1 - ramp(t, WORKSPACE.at, 1, travel))}
        />
        <Lying
          at={[left + 0.8 / camera.scale, front - 0.7 / camera.scale]}
          size={36 / camera.scale}
          fill="#ffffff"
          opacity={fade(t, WORKSPACE.at + 0.7)}
        >
          Workspace
        </Lying>
      </Ground>
    </Sheet>
  )
}
