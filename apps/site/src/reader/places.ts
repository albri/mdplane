// Where each task stands in the overview. Tasks take their places in the order they were added, each
// beside its file's others, so the picture only grows outwards and nothing already there moves.
import { folderOf } from '../model.ts'

export type Place = readonly [column: number, row: number]

// `edge` is the free places beside its tasks, and `sum` adds up where they stand.
type Group = { path: string; count: number; sum: [number, number]; edge: Map<number, Place> }

// How far around a task no other file can start, and how far around it none can grow.
const START = 3
const GROW = 2

const key = (column: number, row: number) => column * 8192 + row

function* around([column, row]: Place, reach: number): Generator<Place> {
  for (let i = -reach; i <= reach; i++) {
    for (let j = -reach; j <= reach; j++) yield [column + i, row + j]
  }
}

function centre(groups: Group[]): Place {
  const count = groups.reduce((n, group) => n + group.count, 0)
  if (count === 0) return [0, 0]
  const middle = (axis: 0 | 1) => groups.reduce((n, { sum }) => n + sum[axis], 0) / count
  return [middle(0), middle(1)]
}

export class Places {
  readonly of = new Map<number, Place>()
  private readonly groups = new Map<string, Group>()
  private readonly taken = new Set<number>()
  private readonly started = new Set<number>()
  // Whose each place near a task is, or null when it's between two files.
  private readonly near = new Map<number, Group | null>()
  private readonly shape: number

  // `shape` is how much wider than tall the picture should come out.
  constructor(shape: number) {
    this.shape = shape
  }

  add(seq: number, path: string): void {
    const known = this.groups.get(path)
    const group = known ?? { path, count: 0, sum: [0, 0], edge: new Map() }
    const place = known ? this.beside(known) : this.start(path)
    const [column, row] = place
    this.groups.set(path, group)
    this.of.set(seq, place)
    this.taken.add(key(column, row))
    group.count += 1
    group.sum[0] += column
    group.sum[1] += row
    group.edge.delete(key(column, row))
    for (const next of [
      [column + 1, row],
      [column - 1, row],
      [column, row + 1],
      [column, row - 1],
    ] as const) {
      if (!this.taken.has(key(...next))) group.edge.set(key(...next), next)
    }
    for (const [i, j] of around(place, START)) this.started.add(key(i, j))
    for (const [i, j] of around(place, GROW)) {
      const owner = this.near.get(key(i, j))
      this.near.set(key(i, j), owner === undefined || owner === group ? group : null)
    }
  }

  // How far apart two places look once the grid is drawn at an angle.
  private far([column, row]: Place, [x, y]: Place): number {
    const [across, down] = [column - x - (row - y), column - x + (row - y)]
    return (across / this.shape) ** 2 + (down * 0.577) ** 2
  }

  // A new file starts near the others in its folder, or else near the middle.
  private start(path: string): Place {
    const groups = [...this.groups.values()]
    const folder = folderOf(path)
    const kin = folder ? groups.filter((group) => folderOf(group.path) === folder) : []
    return this.nearest(centre(kin.length > 0 ? kin : groups))
  }

  private beside(group: Group): Place {
    const middle = centre([group])
    const isOurs = (place: Place) => {
      const owner = this.near.get(key(...place))
      return !this.taken.has(key(...place)) && (owner === undefined || owner === group)
    }
    let best: Place | null = null
    for (const place of group.edge.values()) {
      if (best && this.far(place, middle) >= this.far(best, middle)) continue
      if (isOurs(place)) best = place
    }
    // Other files can close one in. Then it carries on in the nearest place with room to grow again.
    return best ?? this.nearest(middle)
  }

  // The nearest place with nothing around it.
  private nearest(from: Place): Place {
    const middle: Place = [Math.round(from[0]), Math.round(from[1])]
    let best: Place | null = null
    // Square by square outwards, until nothing further out could look nearer.
    for (let reach = 0; ; reach++) {
      for (let i = -reach; i <= reach; i++) {
        const step = Math.abs(i) === reach ? 1 : 2 * reach || 1
        for (let j = -reach; j <= reach; j += step) {
          const place: Place = [middle[0] + i, middle[1] + j]
          if (best && this.far(place, from) >= this.far(best, from)) continue
          if (!this.started.has(key(...place))) best = place
        }
      }
      // The nearest a square's edge can look is 0.87 of its reach, less for a middle that was rounded.
      if (best && Math.sqrt(this.far(best, from)) <= reach * 0.87 - 1) return best
    }
  }
}
