// The agents that hop about the landing page's pictures, and what else moves in them.
import { eyes, faces, type Spot } from './iso.ts'
import { over, type Play } from './play.ts'

export interface Pose {
  x: number
  y: number
  z: number
  // Less than nothing is a stretch.
  squash: number
  shown: number
}

export function make(name: string, className = ''): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name)
  el.setAttribute('class', className)
  return el
}

export function outline(els: Iterable<Element>, shapes: string[]): void {
  for (const [i, el] of [...els].entries()) el.setAttribute('d', shapes[i] ?? '')
}

export class Agent {
  readonly size: number
  readonly pose: Pose
  readonly el = make('g', 'block is-agent')
  awake = true
  // For a picture with more than one, to keep whoever is nearer in front.
  drawn = () => {}
  private readonly parts = ['', '', '', 'eye', 'look'].map((name) => make('path', name))

  // It drops in from above.
  constructor(colour: number, size: number, [x, y]: Spot) {
    this.size = size
    this.pose = { x, y, z: 2.4, squash: 0, shown: 0 }
    this.el.setAttribute('data-colour', String(colour))
    this.el.append(...this.parts)
  }

  draw(): void {
    const { size, pose, awake } = this
    const { x, y, z, squash, shown } = pose
    const [wide, tall] = [size * (1 + squash * 0.35), size * (1 - squash)]
    const spot: Spot = [x - (wide - size) / 2, y - (wide - size) / 2, z]
    outline(this.parts, [...faces(spot, [wide, wide, tall]), ...eyes(spot, wide, awake, tall)])
    this.el.setAttribute('opacity', String(shown))
    this.drawn()
  }

  *move(to: Partial<Pose>, ms: number, high = 0): Play {
    const { pose } = this
    const from = { ...pose }
    yield* over(ms, (k) => {
      for (const key of ['x', 'y', 'z', 'squash', 'shown'] as const) {
        const end = to[key]
        if (end !== undefined) pose[key] = from[key] + (end - from[key]) * k
      }
      if (high) pose.z = from.z + ((to.z ?? from.z) - from.z) * k + high * 4 * k * (1 - k)
      this.draw()
    })
  }

  *land(): Play {
    yield* this.move({ squash: 0.28 }, 70)
    yield* this.move({ squash: 0 }, 140)
  }

  *hop(to: Partial<Pose>, ms: number, high: number): Play {
    yield* this.move({ squash: 0.2 }, 80)
    yield* this.move({ ...to, squash: -0.08 }, ms, high)
  }

  *enter(): Play {
    yield* this.move({ z: 0, shown: 1 }, 340, 0.6)
    yield* this.land()
  }

  // Off whatever it ran into, with its eyes shut.
  *recoil(to: Partial<Pose>): Play {
    this.awake = false
    yield* this.move({ z: 0, ...to }, 320, 0.6)
    this.awake = true
  }
}
