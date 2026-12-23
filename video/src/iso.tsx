// The site's isometric drawings as components, so the film can move their parts. The geometry is the
// site's (apps/site/src/iso.ts), and so are the class names, which bring the site's colours.
import type { CSSProperties, ReactNode } from 'react'
import { eyes, faces, flat, line, shape, type Size, type Spot } from '../../apps/site/src/iso.ts'
import { H, MONO, SANS, W } from './theme.ts'

export type Kind =
  | 'paper'
  | 'blue'
  | 'mid'
  | 'built'
  | 'planned'
  | 'plate'
  | 'edited'
  | 'absent'
  | 'broken'

export function Block({
  at,
  size,
  kind,
  agent,
  face,
  side,
  top = 1,
}: {
  at: Spot
  size: Size
  kind?: Kind
  // An agent's place in the session, which sets its colour.
  agent?: number
  // A colour of its own, for a block on its way from one kind to another.
  face?: string | undefined
  // The colour its sides are shaded with, and how much of its top shows.
  side?: string
  top?: number
}) {
  const style: CSSProperties & { '--face'?: string; '--side'?: string } = {
    ...(face && { '--face': face }),
    ...(side && { '--side': side }),
  }
  // A cube has eyes. One lying flat, at the head of what it wrote, has no side to put them on.
  const [whites, looks] = agent !== undefined && size[0] === size[2] ? eyes(at, size[0], true) : []
  return (
    <g className={`block is-${kind ?? 'agent'}`} data-colour={agent} style={style}>
      {faces(at, size).map((d, i) => (
        <path key={i} d={d} opacity={i === 2 ? top : 1} />
      ))}
      {whites ? <path className="eye" d={whites} /> : null}
      {looks ? <path className="look" d={looks} /> : null}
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
  anchor?: 'start' | 'middle' | 'end'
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

// Where the origin is on screen, and how large a unit is drawn.
export type Camera = { x: number; y: number; scale: number }

const view = ({ x, y, scale }: Camera) => `translate(${x} ${y}) scale(${scale})`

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
