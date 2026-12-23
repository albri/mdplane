// The logo. It's a file as one block, so it opens the film by lying down as the job's first file, and
// closes it by folding up again from a file's log.
import type { Entry } from '@mdplane/contract/core'
import { interpolateColors } from 'remotion'
import { place, type Size, type Spot } from '../../../apps/site/src/iso.ts'
import { backToFront, FRAMES, type Pose, sidesOf, Tower } from '../../../apps/site/src/tower.ts'
import { Block, Sheet } from '../iso.tsx'
import type { Job } from '../job.ts'
import { mix, ramp, travel, useT } from '../motion.tsx'
import { HISTORY, NAME, OPENED, sheetAt, RAISED } from '../script.ts'
import { MONO, SANS } from '../theme.ts'

type Solid = { at: Spot; size: Size }

// The logo's blocks (apps/site/src/figures.ts), around the spot the camera looks at. Its newest entry
// has only got as far as the corner, so it's all but flat.
const WIDE = 5
const EACH = 1.42
const THICK = 0.8
const BRIEF: Solid = { at: [-2.5, -2.5, 2 * EACH], size: [WIDE, WIDE, 2.1] }
const ENTRY: Solid = { at: [-2.5, -2.5, EACH], size: [WIDE, WIDE, THICK] }
const NEWEST: Solid = { at: [-2.5, -2.5, 0], size: [0.01, WIDE, THICK] }
// A file's ground in the overview, under four tasks.
const PLATE: Solid = { at: [-5.02, -5.02, -0.42], size: [10.04, 10.04, 0.42] }

const WHITE = '#ffffff'
const NEW = '#a9bdff'
// It's small in the logo, so its sides are shaded deeper there.
const SHADE = '#4c6ff0'

const between = (a: Solid, b: Solid, k: number): Solid => {
  const [x, y, z = 0] = a.at
  const [u, v, w = 0] = b.at
  return {
    at: [mix(x, u, k), mix(y, v, k), mix(z, w, k)],
    size: [
      mix(a.size[0], b.size[0], k),
      mix(a.size[1], b.size[1], k),
      mix(a.size[2], b.size[2], k),
    ],
  }
}

export function Opening() {
  const t = useT()
  if (t >= OPENED) return null
  const down = ramp(t, 1.5, OPENED - 1.5, travel)
  const colour = (from: string) => interpolateColors(down, [0.35, 1], [from, '#1c45dc'])
  const shade = interpolateColors(down, [0, 1], [SHADE, '#122f9f'])
  return (
    <div className="on-band">
      <Sheet camera={sheetAt(t)}>
        {[
          { from: NEWEST, face: NEW },
          { from: ENTRY, face: WHITE },
          { from: BRIEF, face: WHITE },
        ].map(({ from, face }, i) => (
          <Block
            key={i}
            {...between(from, PLATE, down)}
            kind="paper"
            face={colour(face)}
            side={shade}
            top={i === 2 ? 1 : 0}
          />
        ))}
      </Sheet>
    </div>
  )
}

const RED = '#f4503f'
const RED_SIDE = '#6b120a'
const BLUE_SIDE = '#7f9cff'
const INK = '#0b1222'

// The site's own tower (apps/site/src/tower.ts), of entries on either side of the one that's changed.
const UNDER = 2
const ENTRIES = 9
const tower = new Tower(ENTRIES, UNDER)
// Its middle is over the spot the camera looks at, as the logo's is.
const OFFSET: Spot = [-2, -2, -0.6]

// Everything's put back, the way it fell, before it folds up.
const frameAt = (t: number) =>
  Math.round(
    Math.min(FRAMES, Math.max(0, t - HISTORY.falls) * 60) *
      (1 - ramp(t, HISTORY.back, 0.7, travel)),
  )
const foldAt = (t: number) => ramp(t, HISTORY.fold, 1.5, travel)

// Where each entry goes when it folds up: the newest is the brief, and the next two are the logo's
// others. The rest go as they reach the last.
const FOLDED = [NEWEST, ENTRY, BRIEF]
const foldedTo = (i: number) => FOLDED[i - ENTRIES + FOLDED.length] ?? NEWEST

function Logged({ entry, i, pose }: { entry: Entry; i: number; pose: Pose }) {
  const t = useT()
  const fold = foldAt(t)
  const here = ramp(t, HISTORY.entries + i * HISTORY.apart, 0.55)
  const wrong = i === UNDER ? ramp(t, HISTORY.edit, 0.4) * (1 - ramp(t, HISTORY.back, 0.7)) : 0
  const [x, y, z = 0] = OFFSET
  if (fold > 0) {
    const [px, py, pz] = pose.at
    const stands: Solid = { at: [px - 2 + x, py - 2 + y, pz - 0.4 + z], size: [4, 4, 0.8] }
    const last = foldedTo(i)
    return (
      <g opacity={i < ENTRIES - FOLDED.length ? 1 - ramp(fold, 0.5, 0.4) : 1}>
        <Block
          {...between(stands, last, fold)}
          kind="paper"
          face={interpolateColors(fold, [0, 1], [WHITE, last === NEWEST ? NEW : WHITE])}
          side={interpolateColors(fold, [0, 1], [BLUE_SIDE, SHADE])}
          top={i === ENTRIES - 1 ? 1 : 0}
        />
      </g>
    )
  }
  const ink = interpolateColors(wrong, [0, 1], [INK, WHITE])
  const words = {
    left: { text: `#${entry.seq} ${entry.author.replace(/@.*/, '')}`, style: BOLD },
    front: { text: entry.hash.slice(0, 7), style: i >= UNDER && frameAt(t) > 0 ? STRUCK : HASH },
    top: { text: i === UNDER ? 'Edited' : '', style: LARGE },
  }
  // The words go before the blocks start to fold.
  const written = 1 - ramp(t, HISTORY.fold - 0.3, 0.3)
  return (
    <g
      opacity={Math.min(1, here * 1.6)}
      transform={`translate(${place(OFFSET).join(' ')}) translate(0 ${(1 - here) * -110})`}
    >
      {sidesOf(pose).map(({ name, d, shade, text }, n) => (
        <g key={n}>
          <path
            d={d}
            fill={interpolateColors(
              shade,
              [0, 100],
              [
                interpolateColors(wrong, [0, 1], [WHITE, RED]),
                interpolateColors(wrong, [0, 1], [BLUE_SIDE, RED_SIDE]),
              ],
            )}
          />
          {name ? (
            <text
              transform={text}
              fill={ink}
              opacity={name === 'top' ? wrong : written}
              style={words[name].style}
            >
              {words[name].text}
            </text>
          ) : null}
        </g>
      ))}
    </g>
  )
}

const BOLD = { fontFamily: SANS, fontWeight: 650, fontSize: 19, letterSpacing: '-0.01em' }
const LARGE = { ...BOLD, fontSize: 34 }
const HASH = { fontFamily: MONO, fontSize: 20 }
const STRUCK = { ...HASH, textDecoration: 'line-through' }

export function History({ job }: { job: Job }) {
  const t = useT()
  if (t < HISTORY.entries - 0.1) return null
  const poses = tower.at(frameAt(t))
  const log = job.log.slice(job.edited - 1 - UNDER)
  return (
    <div className="on-band">
      <Sheet camera={sheetAt(t)}>
        {backToFront(poses).map((i) => {
          const [entry, pose] = [log[i], poses[i]]
          return entry && pose ? <Logged key={i} entry={entry} i={i} pose={pose} /> : null
        })}
      </Sheet>
    </div>
  )
}

export function Wordmark() {
  const t = useT()
  const k = 1 - ramp(t, 1.3, 0.4, travel) + ramp(t, NAME, 0.6)
  return (
    <div
      style={{
        position: 'absolute',
        left: 798,
        top: 460 - (t > 45 ? RAISED : 0),
        height: 147,
        display: 'flex',
        alignItems: 'center',
        fontFamily: SANS,
        fontWeight: 650,
        fontSize: 133,
        lineHeight: 1,
        letterSpacing: '-0.025em',
        color: WHITE,
        opacity: k,
        transform: `translateX(${(1 - k) * -40}px)`,
      }}
    >
      mdplane
    </div>
  )
}
