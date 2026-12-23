// The pictures that aren't the film: its poster, the README's two diagrams and the site's share card.
import type { CSSProperties, ReactNode } from 'react'
import { AbsoluteFill, Sequence } from 'remotion'
import { figures } from '../../apps/site/src/figures.ts'
import { line, type Size, type Spot } from '../../apps/site/src/iso.ts'
import { ADDRESS, DURATION, Film, TITLE } from './Film.tsx'
import { Block, type Camera, Grid, Lying, Shadow, Sheet } from './iso.tsx'
import { BLUE, DEEP, FPS, H, MONO, SANS, W, X } from './theme.ts'

const words = (fontSize: number, fontWeight = 400): CSSProperties => ({
  fontFamily: SANS,
  fontSize,
  fontWeight,
  lineHeight: 1.4,
  letterSpacing: fontWeight > 500 ? '-0.02em' : 0,
})

// ---------- the poster ----------

const POSTER_AT = 8
const LENGTH = `${Math.floor(DURATION / 60)}:${String(DURATION % 60).padStart(2, '0')}`

// One frame of the film, with a play button.
export function Poster() {
  return (
    <>
      <Sequence from={-POSTER_AT * FPS}>
        <Film />
      </Sequence>
      <div
        style={{
          position: 'absolute',
          left: X,
          bottom: 84,
          display: 'flex',
          alignItems: 'center',
          gap: 24,
          fontFamily: MONO,
          fontSize: 30,
          color: '#dde5ff',
        }}
      >
        <svg width={84} height={84} viewBox="0 0 84 84">
          <circle cx={42} cy={42} r={42} fill="#ffffff" />
          <path d="M33 26v32l26-16z" fill={BLUE} />
        </svg>
        {LENGTH}
      </div>
    </>
  )
}

// ---------- the README's diagrams ----------

const CUBE: Size = [0.9, 0.9, 0.9]

const Wire = ({ through }: { through: Spot[] }) => <path className="wire" d={line(...through)} />

const Brief = () => (
  <>
    <Shadow at={[0, 0]} size={[7, 3, 0]} />
    <Block at={[0, 0]} size={[7, 3, 0.9]} kind="paper" />
    <Lying at={[3.5, 1.82, 0.9]} size={36} anchor="middle">
      <tspan fill="#8297e0">#</tspan> Release 2.4
    </Lying>
  </>
)

// Shown on GitHub's own page, light or dark, so each brings its ground with it. The corners are
// square because whatever lies outside a round one is white, and shows on a dark page.
const Panel = ({ ground, children }: { ground: string; children: ReactNode }) => (
  <AbsoluteFill className="on-band" style={{ background: ground, overflow: 'hidden' }}>
    {children}
  </AbsoluteFill>
)

export const HOW = { width: 1600, height: 820 }
const HOW_CAMERA: Camera = { x: 358, y: 405, scale: 1.56 }

const Named = ({ at: [x, y], name, link }: { at: Spot; name: string; link: string }) => (
  <>
    <Lying at={[x, y]} size={21} anchor="end" fill="#ffffff">
      {name}
    </Lying>
    <Lying at={[x, y + 0.65]} size={17} mono anchor="end" fill="#dde5ff">
      {link}
    </Lying>
  </>
)

const ROWS = [
  { y: 3.7, order: 1, text: 'Upgrade CI to Node 22' },
  { y: 5, order: 3, text: 'Run the Postgres 17 migration' },
  { y: 6.3, order: 2, text: 'Update the API reference' },
]

// The reader's board as an object: what's open, in progress and done.
const BOARD: Spot = [9.4, 3.4]
const CARDS: Array<[column: number, row: number, kind: 'planned' | 'mid' | 'built']> = [
  [0, 0, 'planned'],
  [1, 0, 'mid'],
  [1, 1, 'mid'],
  [2, 0, 'built'],
  [2, 1, 'built'],
  [2, 2, 'built'],
]

export function HowItWorks() {
  const [bx, by] = BOARD
  const card: Size = [1.3, 0.8, 0.2]
  return (
    <Panel ground={BLUE}>
      <Grid camera={HOW_CAMERA} />
      <Sheet camera={HOW_CAMERA} style={HOW}>
        <Wire
          through={[
            [-2.3, 1.5],
            [0, 1.5],
          ]}
        />
        {ROWS.map(({ y }) => (
          <Wire
            key={y}
            through={[
              [-2.3, y + 0.5],
              [0, y + 0.5],
            ]}
          />
        ))}
        <Wire
          through={[
            [7, 1.5],
            [bx + 2.5, 1.5],
            [bx + 2.5, by],
          ]}
        />
        {ROWS.map(({ y, order, text }) => (
          <g key={y}>
            <Shadow at={[0, y]} size={[7, 1, 0]} />
            <Block at={[1, y]} size={[6, 1, 0.5]} kind="paper" />
            <Block at={[0, y]} size={[1, 1, 0.5]} agent={order} />
            <Lying at={[1.45, y + 0.64, 0.5]} size={14.5}>
              {text}
            </Lying>
          </g>
        ))}
        <Brief />
        {[{ y: 1.05, order: 0 }, ...ROWS.map(({ y, order }) => ({ y: y + 0.05, order }))].map(
          ({ y, order }) => (
            <g key={y}>
              <Shadow at={[-3.2, y]} size={CUBE} />
              <Block at={[-3.2, y]} size={CUBE} agent={order} />
            </g>
          ),
        )}
        <Named at={[-3.6, 1.3]} name="Your agent" link="write link" />
        <Named at={[-3.6, 5.2]} name="Other agents" link="append link" />
        <Shadow at={BOARD} size={[5, 3.6, 0]} />
        <Block at={BOARD} size={[5, 3.6, 0.3]} kind="plate" />
        {CARDS.map(([column, row, kind]) => {
          const [x, y]: Spot = [bx + 0.3 + column * 1.55, by + 0.3 + row * 1.05]
          return (
            <g key={`${column}${row}`}>
              <Block at={[x, y, 0.3]} size={card} kind={kind} />
              {kind === 'built' ? (
                <path
                  className="tick"
                  d={line([x + 0.4, y + 0.2, 0.5], [x + 0.4, y + 0.5, 0.5], [x + 1, y + 0.5, 0.5])}
                />
              ) : null}
            </g>
          )
        })}
        <Lying at={[bx + 0.1, by + 4.55]} size={21} fill="#ffffff">
          You
        </Lying>
        <Lying at={[bx + 1.45, by + 4.55]} size={17} mono fill="#dde5ff">
          your own link
        </Lying>
      </Sheet>
    </Panel>
  )
}

export const BUILT = { width: 1600, height: 960 }

const PARTS = [
  ['Agents, browsers and scripts', 'Every request goes to one Worker.'],
  ['Worker', 'Validates, rate-limits and routes by workspace ID.'],
  ['Durable Object', 'One for each workspace, with its log, files and links in SQLite.'],
] as const

export const HowItIsBuilt = () => (
  <Panel ground={DEEP}>
    <Grid camera={{ x: 700, y: 560, scale: 1.65 }} />
    <div
      className="built"
      style={{ position: 'absolute', inset: '88px 90px auto' }}
      dangerouslySetInnerHTML={{ __html: figures['architecture'] ?? '' }}
    />
    <div
      style={{
        position: 'absolute',
        inset: 'auto 0 0',
        padding: '60px 72px 56px',
        // The grid fades out before the words.
        background: `linear-gradient(transparent, ${DEEP} 40%)`,
        display: 'grid',
        gridTemplateColumns: 'repeat(3, 1fr)',
        gap: 48,
      }}
    >
      {PARTS.map(([name, does]) => (
        <div key={name}>
          <div style={{ ...words(30, 650), color: '#ffffff' }}>{name}</div>
          <div style={{ ...words(26), color: '#dde5ff' }}>{does}</div>
        </div>
      ))}
    </div>
  </Panel>
)

// ---------- the share card ----------

// The picture a link preview shows. The author's other projects have cards on the same frame, and
// the cards are shown side by side, so the positions here are the frame's: the logo at the top left,
// the title under it, a figure on the right, and a caption and an address on one baseline along the
// bottom. It's laid out at its real size, 1200 × 630, and enlarged for sharper edges.
const CARD = { width: 1200, height: 630, left: 74, right: 72 }
const CARD_SCALE = W / CARD.width
export const CARD_SIZE = { width: W, height: CARD.height * CARD_SCALE }

const Mark = ({ height }: { height: number }) => (
  <div
    style={{ height, width: (height * 14) / 16 }}
    dangerouslySetInnerHTML={{ __html: figures['mark'] ?? '' }}
  />
)

// What an iPhone or iPad shows on its Home Screen. It rounds the corners itself.
export const TOUCH_ICON = { width: 180, height: 180 }
export const TouchIcon = () => (
  <AbsoluteFill style={{ background: BLUE, alignItems: 'center', justifyContent: 'center' }}>
    <Mark height={118} />
  </AbsoluteFill>
)

export const Card = () => (
  <AbsoluteFill className="on-band" style={{ background: BLUE }}>
    <Grid camera={{ x: 1200, y: 460, scale: 1.4 }} />
    <div
      style={{
        position: 'absolute',
        width: CARD.width,
        height: CARD.height,
        transform: `scale(${CARD_SCALE})`,
        transformOrigin: '0 0',
        color: '#ffffff',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: CARD.left,
          top: 70,
          height: 44,
          display: 'flex',
          alignItems: 'center',
          gap: 18,
          ...words(38, 650),
        }}
      >
        <Mark height={54} />
        mdplane
      </div>
      <div
        style={{
          position: 'absolute',
          left: CARD.left,
          top: 178,
          width: 500,
          ...words(56, 650),
          lineHeight: 1.1,
          letterSpacing: '-0.032em',
        }}
      >
        {TITLE}
      </div>
      <div
        style={{ position: 'absolute', left: 576, top: 140, width: 590 }}
        dangerouslySetInnerHTML={{ __html: figures['model'] ?? '' }}
      />
      <div
        style={{
          position: 'absolute',
          left: CARD.left,
          right: CARD.right,
          // The foot of the line: it puts the baseline level with the other cards'.
          bottom: 60,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          ...words(22),
          lineHeight: 1,
          color: '#dde5ff',
        }}
      >
        {/* From the site's footer: "mdplane is open source under the MIT licence." */}
        Open source under the MIT licence
        <span style={{ fontFamily: MONO }}>{ADDRESS}</span>
      </div>
    </div>
  </AbsoluteFill>
)

export const POSTER = { width: W, height: H }
