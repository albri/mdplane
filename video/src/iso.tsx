// The site's isometric drawings as components, so the film can move their parts. The geometry is the
// site's (apps/site/src/iso.ts), and so are the class names, which bring the site's colours.
import type { CSSProperties, ReactNode } from 'react'
import { faces, flat, line, shape, type Size, type Spot } from '../../apps/site/src/iso.ts'
import { mix } from './motion.tsx'
import { H, MONO, SANS, W } from './theme.ts'

export type Kind = 'paper' | 'blue' | 'mid' | 'done' | 'edited' | 'absent' | 'broken'

export function Block({
  at,
  size,
  kind,
  agent,
  face,
}: {
  at: Spot
  size: Size
  kind?: Kind
  // An agent's place in the session, which sets its colour.
  agent?: number
  // A colour of its own, for a block on its way from one kind to another.
  face?: string | undefined
}) {
  const style: CSSProperties & { '--face'?: string } = face ? { '--face': face } : {}
  return (
    <g className={`block is-${kind ?? 'agent'}`} data-colour={agent} style={style}>
      {faces(at, size).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </g>
  )
}

export const Shadow = ({
  at: [x, y],
  size: [w, d],
  k = 1,
}: {
  at: Spot
  size: Size
  k?: number
}) => (
  <path
    className="shadow"
    opacity={k}
    d={shape(
      [x + 0.1, y + 0.3],
      [x + 0.1 + w, y + 0.3],
      [x + 0.1 + w, y + 0.3 + d],
      [x + 0.1, y + 0.3 + d],
    )}
  />
)

// Text lying flat, along x.
export const Lying = ({
  at,
  size,
  mono = false,
  anchor = 'start',
  fill = '#0b1222',
  opacity = 1,
  children,
}: {
  at: Spot
  size: number
  mono?: boolean
  anchor?: 'start' | 'end'
  fill?: string
  opacity?: number
  children: ReactNode
}) => (
  <text
    transform={flat(at)}
    textAnchor={anchor}
    fill={fill}
    opacity={opacity}
    style={{
      fontFamily: mono ? MONO : SANS,
      fontSize: size,
      fontWeight: mono ? 400 : 650,
      letterSpacing: mono ? 0 : '-0.02em',
    }}
  >
    {children}
  </text>
)

// Where the origin is on screen, how large a unit is drawn, and how far the sheet has tilted up
// from its plan (0) into isometric (1).
export type Camera = { x: number; y: number; scale: number; tilt: number }

// From the isometric drawing back to its plan, where x runs across and y down.
const PLAN = [1 / Math.sqrt(3), 1 / Math.sqrt(3), -1, 1] as const
const LEVEL = [1, 0, 0, 1] as const

const view = ({ x, y, scale, tilt }: Camera) =>
  `translate(${x} ${y}) scale(${scale}) matrix(${PLAN.map((n, i) => mix(n, LEVEL[i] ?? 0, tilt)).join(' ')} 0 0)`

// Everything on the sheet, seen by one camera.
export const Sheet = ({
  camera,
  style,
  children,
}: {
  camera: Camera
  style?: CSSProperties
  children: ReactNode
}) => (
  <svg width={W} height={H} style={{ position: 'absolute', inset: 0, ...style }}>
    <g transform={view(camera)}>{children}</g>
  </svg>
)

// How far the grid's lines run, in units each way.
const FAR = 90
const GRID = Array.from({ length: 2 * FAR + 1 }, (_, i) => i - FAR)
  .map((n) => line([n, -FAR], [n, FAR]) + line([-FAR, n], [FAR, n]))
  .join('')

// The drafting grid, a line to a unit. It's clearest away from the words.
export const Grid = ({ camera }: { camera: Camera }) => (
  <Sheet
    camera={camera}
    style={{
      maskImage: 'radial-gradient(ellipse 72% 80% at 62% 58%, #000 25%, #0005 75%, #0002)',
    }}
  >
    <path
      d={GRID}
      fill="none"
      stroke="#ffffff"
      // Fainter from further off, where the lines are closer together.
      strokeOpacity={0.05 + 0.09 * Math.min(1, camera.scale)}
      strokeWidth={1.25}
      vectorEffect="non-scaling-stroke"
    />
  </Sheet>
)
