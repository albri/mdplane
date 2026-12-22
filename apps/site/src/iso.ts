// The site's drawings are solid blocks on a drafting grid, seen in isometric, so every edge runs at
// 30° or straight up. A unit is a seventh of the logo's width, as it is in the logo. x runs
// up and to the right, y down and to the right, and z straight up.
export const UNIT = 40
const COS = Math.sqrt(3) / 2

export type Spot = readonly [x: number, y: number, z?: number]
export type Size = readonly [width: number, depth: number, height: number]

const round = (n: number) => Math.round(n * 10) / 10

// Where a spot on the grid is in the drawing.
export const place = ([x, y, z = 0]: Spot): [number, number] => [
  round((x + y) * COS * UNIT),
  round(((y - x) / 2 - z) * UNIT),
]

export const line = (...spots: Spot[]): string => `M${spots.map(place).join('L')}`
export const shape = (...spots: Spot[]): string => `${line(...spots)}Z`

// The three faces of a block that can be seen: its left, its front and its top.
export function faces([x, y, z = 0]: Spot, [width, depth, height]: Size): string[] {
  const [right, front, top] = [x + width, y + depth, z + height]
  return [
    shape([x, y, z], [x, front, z], [x, front, top], [x, y, top]),
    shape([x, front, z], [right, front, z], [right, front, top], [x, front, top]),
    shape([x, y, top], [right, y, top], [right, front, top], [x, front, top]),
  ]
}

// Lays text flat, along x, starting from a spot.
export const flat = (spot: Spot): string =>
  `matrix(${[COS, -0.5, COS, 0.5, ...place(spot)].join(',')})`
