// The overview's solids: boxes seen from a camera that can turn around them. At rest the camera sees
// them as the site's drawings do, with every edge at 30° or straight up.
export type Point = readonly [x: number, y: number, z: number]
export type Spot = readonly [x: number, y: number]
export type Colour = readonly [red: number, green: number, blue: number]

const WIDE = Math.sqrt(1.5)
const DEEP = Math.SQRT1_2
const TALL = 1

// Part of the picture, by its sides.
export type Box = readonly [left: number, top: number, right: number, bottom: number]

export const touches = (a: Box, b: Box): boolean =>
  a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
export const union = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
]

export const REST = Math.PI / 4
export const QUARTER = Math.PI / 2

export class Camera {
  yaw = REST
  scale = 30
  x = 0
  y = 0

  // Where a point is in the picture, before the picture is scaled and moved.
  flat([x, y, z]: Point, yaw = this.yaw): Spot {
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)]
    return [(x * cos - y * sin) * WIDE, (x * sin + y * cos) * DEEP - z * TALL]
  }

  at(point: Point): Spot {
    const [x, y] = this.flat(point)
    return [x * this.scale + this.x, y * this.scale + this.y]
  }

  // The part of the picture that holds whatever stands within `far` of a spot, from `low` to `high`,
  // however the camera has turned. Lines run a little past what they go round.
  around([x, y]: Spot, far: number, low: number, high: number): Box {
    const [middle, foot] = this.at([x, y, 0])
    const [wide, deep] = [far * WIDE * this.scale + 2, far * DEEP * this.scale + 2]
    return [
      middle - wide,
      foot - high * this.scale - deep,
      middle + wide,
      foot - low * this.scale + deep,
    ]
  }

  // How near something is to the camera. What's nearer is drawn later.
  depth(x: number, y: number): number {
    return x * Math.sin(this.yaw) + y * Math.cos(this.yaw)
  }
}

export const mix = (a: Colour, b: Colour, t: number): Colour => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
export const css = ([red, green, blue]: Colour, alpha = 1): string =>
  `rgb(${Math.round(red)} ${Math.round(green)} ${Math.round(blue)} / ${alpha})`

// A square's corners in order, in halves of its width.
const CORNERS: readonly Spot[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
]

export const square = (camera: Camera, [x, y, z]: Point, width: number, turn = 0): Spot[] => {
  const [cos, sin, half] = [Math.cos(turn), Math.sin(turn), width / 2]
  return CORNERS.map(([u, v]) =>
    camera.at([x + (u * cos - v * sin) * half, y + (u * sin + v * cos) * half, z]),
  )
}

export type Face = { corners: Spot[]; shade: number }

// The faces of a box that can be seen: the two sides nearest the camera, then the top. `shade` is how
// far each one is from the light.
export function facesOf(
  camera: Camera,
  [x, y, z]: Point,
  width: number,
  height: number,
  turn = 0,
): Face[] {
  const foot = square(camera, [x, y, z], width, turn)
  const top = square(camera, [x, y, z + height], width, turn)
  const faces: Face[] = []
  for (let i = 0; i < 4; i++) {
    const angle = turn - QUARTER + i * QUARTER
    if (camera.depth(Math.cos(angle), Math.sin(angle)) <= 0.001) continue
    const next = (i + 1) % 4
    const corners = [foot[i], foot[next], top[next], top[i]].filter((spot) => spot !== undefined)
    faces.push({ corners, shade: 0.25 - 0.15 * Math.cos(angle + camera.yaw) })
  }
  faces.push({ corners: top, shade: 0 })
  return faces
}

export function trace(pen: CanvasRenderingContext2D, spots: Iterable<Spot>, close = true): void {
  let started = false
  pen.beginPath()
  for (const spot of spots) {
    if (started) pen.lineTo(...spot)
    else pen.moveTo(...spot)
    started = true
  }
  if (close) pen.closePath()
}

export function contains(corners: Spot[], [x, y]: Spot): boolean {
  let inside = false
  let last = corners.at(-1)
  for (const corner of corners) {
    if (last && corner[1] > y !== last[1] > y) {
      const across = ((last[0] - corner[0]) * (y - corner[1])) / (last[1] - corner[1]) + corner[0]
      if (x < across) inside = !inside
    }
    last = corner
  }
  return inside
}
