// The first half of the film, drawn on one sheet. The logo is a file as one block, so it opens out
// into one. Then the file gets its job, the link brings the agents, and they claim its tasks.
import { interpolateColors } from 'remotion'
import { line, type Size, type Spot } from '../../../apps/site/src/iso.ts'
import { Block, type Camera, Lying, Shadow, Sheet } from '../iso.tsx'
import { fade, land, mix, Notes, ramp, Statement, travel, useT } from '../motion.tsx'
import { Sound } from '../sound.tsx'
import { SANS } from '../theme.ts'

const LINK = 'mdplane.dev/a/wk_7Qm2x9Lp4Rt8.••••'

// ---------- the camera ----------

// The logo beside its name.
const LOGO: Camera = { x: 560, y: 590, scale: 0.5 }
const HERO: Camera = { x: 1255, y: 520, scale: 1.25 }
const JOB: Camera = { x: 610, y: 612, scale: 2.2 }
const CLAIMS: Camera = { x: 815, y: 502, scale: 1.78 }
const GONE: Camera = { ...CLAIMS, y: 382 }

const SHOTS: Array<[at: number, dur: number, to: Camera]> = [
  [1.5, 1.8, HERO],
  [9.2, 1.3, JOB],
  [17.7, 1.1, CLAIMS],
  [46.8, 0.9, GONE],
  // Unseen: it goes back to where the film started.
  [73, 0.1, { ...HERO, x: 860, y: 520 }],
  [83.9, 1.7, LOGO],
]

export function cameraAt(t: number): Camera {
  let camera = LOGO
  for (const [at, dur, to] of SHOTS) {
    const k = ramp(t, at, dur, travel)
    camera = {
      x: mix(camera.x, to.x, k),
      y: mix(camera.y, to.y, k),
      scale: mix(camera.scale, to.scale, k),
    }
  }
  return camera
}

// ---------- the logo, as a file ----------

type Solid = readonly [at: Spot, size: Size]

const between = ([x, y, z = 0]: Spot, [u, v, w = 0]: Spot, k: number): Size => [
  mix(x, u, k),
  mix(y, v, k),
  mix(z, w, k),
]
const solid = ([at, size]: Solid) => ({ at, size })
const opened = ([at, size]: Solid, to: Solid, k: number): Solid => [
  between(at, to[0], k),
  between(size, to[1], k),
]

// The logo's blocks (apps/site/src/figures.ts), in the sheet's units. Its newest entry has only got
// as far as the corner, so it's all but flat.
const MARK = {
  newest: [
    [0, 0, 0],
    [0.01, 5, 0.8],
  ],
  entry: [
    [0, 0, 1.42],
    [5, 5, 0.8],
  ],
  brief: [
    [0, 0, 2.84],
    [5, 5, 2.1],
  ],
} as const satisfies Record<string, Solid>
const NEW = '#a9bdff'
// It's small, so its sides are shaded deeper than the file's.
const shade = (open: number) => interpolateColors(open, [0, 1], ['#4c6ff0', '#7f9cff'])

const BRIEF: Solid = [
  [0, 0, 0],
  [7, 3, 0.9],
]

// A file: its brief and two lines of its log. Folded up (0) it's the logo.
function File({ open, lines = 0, rows = 1 }: { open: number; lines?: number; rows?: number }) {
  // The log slides out from under the brief, and back.
  const row = (y: number) => mix(1.5, y, rows)
  const said: Array<
    [y: number, width: number, order: number, who: string, text: string, from: Solid]
  > = [
    [6, 4, 1, 'co', 'Taking this.', MARK.newest],
    [4, 7, 0, 'le', 'Update the API reference.', MARK.entry],
  ]
  return (
    <>
      {said.map(([y, width, order, who, text, from]) => (
        <g key={y} opacity={Math.min(1, rows * 2)}>
          <Shadow at={[0, row(y)]} size={[width, 1, 0]} k={open} />
          <Block
            {...solid(
              opened(
                from,
                [
                  [0, row(y), 0],
                  [width, 1, 0.5],
                ],
                open,
              ),
            )}
            kind="paper"
            side={shade(open)}
            top={ramp(open, 0, 0.3)}
            face={y === 6 ? interpolateColors(open, [0, 1], [NEW, '#ffffff']) : undefined}
          />
          <g opacity={lines}>
            <Block at={[0, row(y)]} size={[1, 1, 0.5]} agent={order} />
            <Lying at={[0.24, row(y) + 0.64, 0.5]} size={15} mono fill="#ffffff">
              {who}
            </Lying>
            <Lying at={[1.35, row(y) + 0.63, 0.5]} size={13.75}>
              {text}
            </Lying>
          </g>
        </g>
      ))}
      <Brief open={open} title={lines} />
    </>
  )
}

export const Brief = ({ open = 1, title = 1 }: { open?: number; title?: number }) => (
  <>
    <Shadow at={[0, 0]} size={[7, 3, 0]} k={open} />
    <Block {...solid(opened(MARK.brief, BRIEF, open))} kind="paper" side={shade(open)} />
    <Lying at={[0.65, 1.9, 0.9]} size={36} opacity={title}>
      <tspan fill="#8297e0">#</tspan> Release 2.4
    </Lying>
  </>
)

// A line drawn from its first spot to its last.
export function Wire({ through, k }: { through: Spot[]; k: number }) {
  if (k <= 0) return null
  return (
    <path
      className="wire"
      d={line(...through)}
      pathLength={1}
      strokeDasharray={1}
      strokeDashoffset={1 - k}
    />
  )
}

function Hero({ t }: { t: number }) {
  // Together in the opening, and again for the end.
  const closing = t > 60
  const open = closing ? 1 - ramp(t, 83.9, 1.7, travel) : ramp(t, 1.5, 1.8, travel)
  const said = closing ? 1 - ramp(t, 83.5, 0.4) : ramp(t, 6.6, 0.5)
  const away = closing ? 0 : 9
  return (
    <g opacity={closing ? ramp(t, 82.7, 0.5) : 1}>
      {closing ? null : (
        <>
          <Wire
            k={ramp(t, 4.9, 0.8, travel) - ramp(t, away, 0.4, travel)}
            through={[
              [-1.5, 6.95],
              [-1.5, -0.05],
            ]}
          />
          <Wire
            k={ramp(t, 4.9, 0.5, travel) - ramp(t, away, 0.4, travel)}
            through={[
              [0, 6.5],
              [-1.5, 6.5],
            ]}
          />
          {HERO_STATIONS.map((y) => (
            <Wire
              key={y}
              k={ramp(t, 5.3, 0.5) - ramp(t, away, 0.4, travel)}
              through={[
                [-1.5, y + 0.45],
                [-3.2, y + 0.45],
              ]}
            />
          ))}
        </>
      )}
      <File open={open} lines={said} rows={closing ? 1 : 1 - ramp(t, 9.3, 0.7, travel)} />
      {closing
        ? null
        : HERO_STATIONS.map((y, order) => (
            <g key={y} style={land(t, LANDS + order * APART, away + order * 0.05)}>
              <Shadow at={[-4, y]} size={CUBE} />
              <Block at={[-4, y]} size={CUBE} agent={order} />
            </g>
          ))}
    </g>
  )
}

// ---------- the job, the link and the claims ----------

export const CUBE: Size = [0.9, 0.9, 0.9]
const HERO_STATIONS = [-0.5, 1.25, 3, 4.75, 6.5]
// When the first of them lands, and how long each waits for the one before.
const LANDS = 5.6
const APART = 0.13

const TASKS = [
  { y: 3.7, text: 'Upgrade CI to Node 22', at: 12.7 },
  { y: 5, text: 'Run the Postgres 17 migration', at: 13.8 },
  { y: 6.3, text: 'Update the API reference', at: 14.9 },
]

const HOME = -3
const TRUNK = -1.6
const BLOCKED = -1.05
const slot = (row: number): Spot => [0.05, (TASKS[row]?.y ?? 0) + 0.05]

type Move = { at: number; dur: number; through: Spot[] }
type Agent = {
  order: number
  name: string
  home: Spot
  lands: number
  moves: Move[]
  quiet?: number
}

const AGENTS: Agent[] = [
  { order: 0, name: 'lead@devbox', home: [HOME, 1.05], lands: 11.7, moves: [] },
  {
    order: 1,
    name: 'codex@ci',
    home: [HOME, 3.75],
    lands: 21.3,
    moves: [{ at: 27.2, dur: 1, through: [slot(0)] }],
  },
  {
    order: 3,
    name: 'opencode@vps',
    home: [HOME, 5.05],
    lands: 21.7,
    moves: [
      {
        at: 30.4,
        dur: 1.1,
        through: [
          [TRUNK - 0.45, 5.05],
          [TRUNK - 0.45, 3.75],
          [BLOCKED, 3.75],
        ],
      },
      {
        at: 33.8,
        dur: 1.2,
        through: [[TRUNK - 0.45, 3.75], [TRUNK - 0.45, 5.05], slot(1)],
      },
    ],
  },
  {
    order: 4,
    name: 'gemini@desktop',
    home: [HOME, 6.35],
    lands: 22.1,
    moves: [{ at: 36.7, dur: 1, through: [slot(2)] }],
    quiet: 40.6,
  },
  {
    order: 2,
    name: 'claude@laptop',
    home: [HOME, 7.65],
    lands: 22.5,
    moves: [{ at: 43.6, dur: 1.2, through: [[TRUNK - 0.45, 7.65], [TRUNK - 0.45, 6.35], slot(2)] }],
  },
]

const apart = (a: Spot, b: Spot) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1])

// How far a row's place is from being taken, from 1 for free to 0.
const free = (y: number, t: number) =>
  Math.min(1, ...AGENTS.map((agent) => apart(whereabouts(agent, t), [0.05, y + 0.05])))

// Where an agent is: along the grid from one spot to the next, at one speed for the whole move.
function whereabouts({ home, moves }: Agent, t: number): Spot {
  let spot = home
  for (const { at, dur, through } of moves) {
    const stops = [spot, ...through]
    const legs = through.map((to, i) => apart(stops[i] ?? to, to))
    let left = legs.reduce((sum, leg) => sum + leg, 0) * ramp(t, at, dur, travel)
    for (const [i, to] of through.entries()) {
      const leg = legs[i] ?? 0
      const k = leg === 0 ? 1 : Math.min(1, left / leg)
      spot = [mix(spot[0], to[0], k), mix(spot[1], to[1], k)]
      left -= leg * k
      if (k < 1) break
    }
  }
  return spot
}

function Work({ t }: { t: number }) {
  const away = 46.8
  const out = (y: number, at: number) => mix(1.7, y, ramp(t, at, 0.7))
  return (
    <g opacity={1 - ramp(t, away, 0.6, travel)}>
      <Wire
        k={ramp(t, 12.1, 0.4)}
        through={[
          [HOME + 0.9, 1.5],
          [0, 1.5],
        ]}
      />
      <Wire
        k={ramp(t, 20.3, 0.9, travel)}
        through={[
          [TRUNK, 1.5],
          [TRUNK, 8.1],
          [HOME + 0.9, 8.1],
        ]}
      />
      {AGENTS.slice(1, -1).map(({ home: [, y], lands }) => (
        <Wire
          key={y}
          k={ramp(t, lands - 0.5, 0.4)}
          through={[
            [TRUNK, y + 0.45],
            [HOME + 0.9, y + 0.45],
          ]}
        />
      ))}
      {AGENTS.map(({ name, home: [x, y], lands }) => (
        <Lying
          key={name}
          at={[x - 0.35, y + 0.62]}
          size={16}
          mono
          anchor="end"
          fill="#ffffff"
          opacity={fade(t, lands + 0.35)}
        >
          {name}
        </Lying>
      ))}
      {TASKS.map(({ y, text, at }) =>
        t < at ? null : (
          <g key={text} opacity={ramp(t, at, 0.2)}>
            <Shadow at={[1, out(y, at)]} size={[6, 1, 0]} />
            <Block at={[1, out(y, at)]} size={[6, 1, 0.5]} kind="paper" />
            <g opacity={free(y, t)}>
              <Block at={[0, out(y, at)]} size={[1, 1, 0.5]} kind="absent" />
            </g>
            <Lying at={[1.7, out(y, at) + 0.64, 0.5]} size={14}>
              {text}
            </Lying>
          </g>
        ),
      )}
      <Brief />
      {AGENTS.map((agent) => {
        const [x, y] = whereabouts(agent, t)
        const quiet = agent.quiet === undefined ? 0 : ramp(t, agent.quiet, 0.8)
        // Its outline goes once someone else needs the place.
        const left = agent.quiet === undefined ? 0 : ramp(t, 44, 0.3)
        return (
          <g key={agent.name} style={land(t, agent.lands)}>
            <g opacity={1 - left}>
              <Shadow at={[x, y]} size={CUBE} k={1 - quiet} />
              {quiet > 0 ? <Block at={[x, y]} size={CUBE} kind="absent" /> : null}
              <g opacity={1 - quiet}>
                <Block at={[x, y]} size={CUBE} agent={agent.order} />
              </g>
            </g>
          </g>
        )
      })}
    </g>
  )
}

// ---------- what it sounds like ----------

// How long after it sets off a block looks as if it has landed, and how long before a move ends an
// agent looks as if it has got there.
const TOUCH = 0.16
const THERE = 0.12

function Sounds() {
  return (
    <>
      <Sound name="move" at={1.5} />
      <Sound name="slab" at={3.1} />
      <Sound name="link" at={4.9} />
      {HERO_STATIONS.map((y, order) => (
        <Sound key={y} name={`agent-${order}`} at={LANDS + order * APART + TOUCH} />
      ))}
      <Sound name="link" at={20.3} />
      {TASKS.map(({ text, at }) => (
        <Sound key={text} name="slab" at={at + TOUCH} />
      ))}
      {AGENTS.map(({ name, order, lands }) => (
        <Sound key={name} name={`agent-${order}`} at={lands + TOUCH} />
      ))}
      {AGENTS.flatMap(({ name, order, moves }) =>
        moves.map(({ at, dur, through }) => (
          <Sound
            key={`${name} ${at}`}
            name={through.at(-1)?.[0] === BLOCKED ? 'refused' : `claim-${order}`}
            at={at + dur - THERE}
          />
        )),
      )}
      {AGENTS.map(({ name, quiet }) =>
        quiet === undefined ? null : <Sound key={name} name="quiet" at={quiet} />,
      )}
      <Sound name="move" at={83.8} />
      <Sound name="close" at={85.3} />
    </>
  )
}

// ---------- all of it ----------

function Wordmark({ t }: { t: number }) {
  const k = 1 - ramp(t, 1.3, 0.4, travel) + ramp(t, 85.3, 0.6)
  return (
    <div
      style={{
        position: 'absolute',
        left: LOGO.x + 215,
        top: 540 - 80,
        height: 147,
        display: 'flex',
        alignItems: 'center',
        fontFamily: SANS,
        fontWeight: 650,
        fontSize: 133,
        lineHeight: 1,
        letterSpacing: '-0.025em',
        color: '#ffffff',
        opacity: k,
        transform: `translateX(${(1 - k) * -40}px)`,
      }}
    >
      mdplane
    </div>
  )
}

export function World() {
  const t = useT()
  const working = t > 10 && t < 60
  return (
    <div className="on-band">
      <Sheet camera={cameraAt(t)}>
        {t < 10.1 || t > 82 ? <Hero t={t} /> : null}
        {working ? <Work t={t} /> : null}
      </Sheet>
      <Wordmark t={t} />
      <Sounds />
      <Statement
        text={'A shared worklog\nany agent can join\nwith one URL.'}
        at={3.4}
        exit={8.8}
        size={104}
        top={350}
      />
      <Statement
        text={'The job goes at the top.\nThe work goes in a log below it.'}
        at={10.3}
        exit={17.4}
      />
      <Statement
        text={"Your agent hands the others a link.\nThere's nothing to install."}
        at={18.2}
        exit={25}
      />
      <Statement
        text={'Agents claim a task first,\nso only one holds it at a time.'}
        at={25.6}
        exit={39}
      />
      <Statement text={'If an agent goes quiet,\nits claim runs out.'} at={39.4} exit={46.6} />
      <Notes
        lines={[
          [19.5, LINK],
          [24.9, ''],
          [27.2, '09:04  codex@ci claims task #2 until 09:14'],
          [30.4, '09:06  opencode@vps tries #2 too: 409, wait 8 minutes'],
          [33.8, '09:06  opencode@vps claims #4 instead'],
          [36.7, '09:07  gemini@desktop claims #5 until 09:17'],
          [39, ''],
          [40.6, '09:17  gemini@desktop has gone quiet, so #5 is free'],
          [43.6, '09:20  claude@laptop claims #5'],
          [46.6, ''],
        ]}
      />
    </div>
  )
}
