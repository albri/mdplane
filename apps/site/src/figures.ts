// The site's drawings, written into its pages when it's built. They share one vocabulary: a slab is
// something written, a cube is an agent in its own colour, a white line is the link they share, and
// a dashed outline is something that isn't there.
import { faces, flat, line, place, shape, type Size, type Spot, UNIT } from './iso.ts'

const path = (className: string, d: string, attributes = '') =>
  `<path class="${className}" d="${d}"${attributes} />`

const block = (className: string, spot: Spot, size: Size, attributes = '') =>
  `<g class="block ${className}"${attributes}>${faces(spot, size)
    .map((d) => `<path d="${d}" />`)
    .join('')}</g>`

const agent = (order: number, spot: Spot, size: Size = [1, 1, 1]) =>
  block('is-agent', spot, size, ` data-colour="${order}"`)

const words = (className: string, spot: Spot, text: string, attributes = '') =>
  `<text class="${className}" transform="${flat(spot)}"${attributes}>${text}</text>`

// A flat rectangle on the grid.
const area = ([x, y, z = 0]: Spot, width: number, depth: number) =>
  shape([x, y, z], [x + width, y, z], [x + width, y + depth, z], [x, y + depth, z])

const shadow = ([x, y]: Spot, width: number, depth: number) =>
  path('shadow', area([x + 0.1, y + 0.3], width, depth))

// The part of the drawing to show, in units of the grid from its origin.
type Frame = readonly [x: number, y: number, width: number, height: number]
const viewBox = (frame: Frame) => frame.map((n) => Math.round(n * UNIT * 10) / 10).join(' ')
const drawing = (className: string, frame: Frame, ...parts: string[]) =>
  `<svg class="${className}" viewBox="${viewBox(frame)}" aria-hidden="true">${parts.join('')}</svg>`

// ---------- the grid ----------

const [across, down] = [place([1, 1])[0], UNIT]

// As a pattern, once for each colour it's drawn in. Everything that draws the grid refers to these.
const pattern = `<svg class="grid-source" width="0" height="0" aria-hidden="true">${[
  'grid',
  'grid-page',
]
  .map(
    (id) =>
      `<pattern id="${id}" width="${across}" height="${down}" patternUnits="userSpaceOnUse"><path d="M0 ${down / 2}L${across / 2} 0L${across} ${down / 2}L${across / 2} ${down}Z" /></pattern>`,
  )
  .join('')}</svg>`

const grid = (id: string) =>
  `<svg class="grid" aria-hidden="true"><rect width="100%" height="100%" fill="url(#${id})" /></svg>`

// ---------- the model on the card that links to the site show ----------

// Where each agent stands, and the line they all join the file by.
const STATIONS = [-0.5, 1.25, 3, 4.75, 6.5]
const TRUNK = -1.5

// A line of the log, drawn at the origin: the stylesheet puts each in its row.
const entry = (order: number, initials: string, said: string, width: number) =>
  `<g class="line" data-colour="${order}">${shadow([0, 0], 1 + width, 1)}${block(
    'is-paper',
    [1, 0],
    [width, 1, 0.5],
  )}${words('said', [1.35, 0.63, 0.5], said)}<g class="who">${block('is-agent', [0, 0], [1, 1, 0.5])}${words('initials', [0.24, 0.64, 0.5], initials)}</g></g>`

const model = drawing(
  'model',
  [-3.7, -4.6, 17.1, 10],
  path('sheet', area([-0.5, -0.5], 8, 8)),
  path(
    'wire',
    line([TRUNK, -0.05], [TRUNK, 6.95]) +
      line([TRUNK, 6.5], [0, 6.5]) +
      STATIONS.map((y) => line([TRUNK, y + 0.45], [-3.2, y + 0.45])).join(''),
  ),
  `<g>${entry(0, 'le', 'Update the API reference.', 4.7)}${entry(1, 'co', 'Taking this.', 2.6)}</g>`,
  shadow([0, 0], 7, 3),
  block('is-paper', [0, 0], [7, 3, 0.9]),
  words('title', [0.65, 1.9, 0.9], '<tspan>#</tspan> Release 2.4'),
  STATIONS.map(
    (y, order) => shadow([-4, y], 0.9, 0.9) + agent(order, [-4, y], [0.9, 0.9, 0.9]),
  ).join(''),
)

// ---------- how it works ----------

// One file at each step: the job set, the link handed out, the tasks held, and the work done.
const ROWS = [3.6, 4.9, 6.2]
const step = (n: 1 | 2 | 3 | 4) => {
  const joined = path(
    'chain-line',
    line([TRUNK, 1.5], [TRUNK, 6.65]) +
      ROWS.map((y) => line([TRUNK, y + 0.45], [-3, y + 0.45])).join(''),
  )
  return drawing(
    'figure',
    [-3.2, -4.6, 15.8, 10.2],
    path('chain-line', line([-3, 1.5], [0, 1.5])),
    n === 2 ? joined : '',
    block('is-blue', [0, 0], [7, 3, 0.9]),
    ...ROWS.flatMap((y, i) => {
      if (n < 3) return [block('is-absent', [0, y], [7, 1, 0.5])]
      return [
        block(n === 3 ? 'is-paper' : 'is-done', [1, y], [6, 1, 0.5]),
        agent(i + 1, [0, y], [1, 1, 0.5]),
        n === 4
          ? path('tick', line([5.4, y + 0.3, 0.5], [5.4, y + 0.7, 0.5], [6.4, y + 0.7, 0.5]))
          : '',
      ]
    }),
    agent(0, [-3.9, 1.05], [0.9, 0.9, 0.9]),
    ...(n === 2 ? ROWS.map((y, i) => agent(i + 1, [-3.9, y], [0.9, 0.9, 0.9])) : []),
  )
}

// ---------- one for each chapter ----------

// A file in layers: the job on top, and the log under it.
const file = drawing(
  'figure',
  [-0.2, -7.1, 9.1, 9.8],
  ...[3, 2, 1, 0].flatMap((order, i) => {
    const z = i * 0.85
    return [block('is-paper', [0, 0, z], [5, 5, 0.3]), agent(order, [0, 4, z], [1, 1, 0.3])]
  }),
  block('is-blue', [0, 0, 3.6], [5, 5, 0.9]),
  words('on-blue is-large', [0.5, 1.4, 4.5], '# The job'),
)

// What each link allows, a layer for each thing: every link has all of the one before it.
const LAYERS = ['is-paper', 'is-mid', 'is-blue']
const tier = (layers: 1 | 2 | 3) =>
  drawing(
    'figure',
    [-0.1, -5.9, 6.6, 7.8],
    ...LAYERS.slice(0, layers).map((layer, z) => block(layer, [0, 0, z * 1.25], [3.6, 3.6, 1.1])),
  )

// Three tasks: two held by one agent each, and one free.
const claims = drawing(
  'figure',
  [-0.2, -3.7, 11.3, 7.1],
  ...[1, 3, null].flatMap((order, row) => {
    const y = row * 2.4
    return [
      block('is-paper', [0, y], [6, 1.7, 0.5]),
      words('task', [2.3, y + 1.15, 0.5], `Task #${[2, 4, 5][row]}`),
      order === null
        ? path('is-absent', area([0.35, y + 0.35, 0.5], 1, 1))
        : agent(order, [0.35, y + 0.35, 0.5]),
    ]
  }),
)

// The chain: one entry edited, and every one after it no longer matching.
const history = drawing(
  'figure',
  [-0.2, -6.4, 10.2, 7.3],
  path('chain-line', line([0.7, 0.7], [8.4, 0.7])),
  ...[4, 3, 2, 1, 0].map((n) =>
    block(
      n < 2 ? 'is-blue' : n === 2 ? 'is-edited' : 'is-broken',
      [n * 2.1, n === 2 ? 1 : 0],
      [1.4, 1.4, 1.4],
    ),
  ),
)

// ---------- under the hood ----------

// Requests come down from the left into the Worker, and it sends each one up to the right, to the
// one object that owns the workspace, among all the others. Each part is named, so that pointing at
// it, or at what the page says about it, can pick it out. A wire belongs to the part at each end.
const BUS = -4.4
const part = (...names: string[]) => ` data-part="${names.join(' ')}"`
const architecture = drawing(
  'architecture',
  [-8.8, -9, 22.4, 10.8],
  path(
    'wire',
    line([-1.7, BUS], [5.1, BUS]) + line([1.7, BUS], [1.7, 0]),
    part('client', 'worker'),
  ),
  ...['Watcher', 'Browser', 'Agent'].flatMap((name, i) => {
    const x = 3.75 - i * 3.4
    return [
      path('wire', line([x + 1.35, BUS], [x + 1.35, -5.6]), part('client', 'worker')),
      block('is-mid', [x, -7], [2.7, 1.4, 0.5], part('client')),
      words('client', [x + 0.3, -6.1, 0.5], name, part('client')),
    ]
  }),
  ...[2, 1, 0].flatMap((i) =>
    [0, 1, 2].flatMap((j) => {
      const spot: Spot = [8 + i * 2, -2.95 + j * 2]
      if (i > 0 || j < 2) return [block('is-quiet', spot, [1.3, 1.3, 1.3])]
      // Its log, files, search, sockets and alarm, one on another.
      return [
        path('wire', line([3.4, 1.7], [8, 1.7]), part('worker', 'object')),
        ...[0, 1, 2, 3, 4].map((layer) =>
          block(
            layer % 2 === 0 ? 'is-paper' : 'is-mid',
            [spot[0], spot[1], layer * 0.5],
            [1.3, 1.3, 0.5],
            part('object'),
          ),
        ),
      ]
    }),
  ),
  block('is-blue', [0, 0], [3.4, 3.4, 0.7], part('worker')),
  words('on-blue is-large', [0.5, 1.95, 0.7], 'Worker', part('worker')),
)

// ---------- small ones, for lists ----------

// An agent's cube, coloured by the element it's in.
const cube = drawing('cube', [-0.03, -1.53, 1.8, 2.06], block('is-agent', [0, 0], [1, 1, 1]))

// Each part of a file: its body, and each kind of entry with the agent that posted it at its head.
const kind = (layer: string, head = 0.4) =>
  drawing(
    'kind',
    [-0.05, -2.5, 4.6, 3.1],
    block(layer, [1, 0], [3.2, 1, 0.4]),
    block('is-agent', [0, 0], [1, 1, head]),
  )
const kinds = {
  'kind-body': drawing(
    'kind',
    [-0.05, -2.85, 5.5, 3.95],
    block('is-blue', [0, 0], [4.2, 2.1, 0.7]),
  ),
  'kind-task': kind('is-paper'),
  // Whoever claims a task stands on it.
  'kind-claim': kind('is-paper', 1),
  'kind-comment': kind('is-mid'),
  // The steps that are done, and the one that isn't.
  'kind-step': drawing(
    'kind',
    [-0.05, -2.5, 4.6, 3.1],
    block('is-absent', [3.3, 0], [0.9, 1, 0.4]),
    block('is-blue', [2.15, 0], [0.9, 1, 0.4]),
    block('is-blue', [1, 0], [0.9, 1, 0.4]),
    block('is-agent', [0, 0], [1, 1, 0.4]),
  ),
  'kind-stuck': kind('is-stuck'),
  // What was stuck, freed.
  'kind-answer': drawing(
    'kind',
    [-0.05, -2.5, 4.6, 3.1],
    block('is-done', [2.65, 0], [1.55, 1, 0.4]),
    block('is-stuck', [1, 0], [1.55, 1, 0.4]),
    block('is-agent', [0, 0], [1, 1, 0.4]),
  ),
  'kind-response': kind('is-done'),
  'kind-cancel': kind('is-absent'),
}

// The way in: a job, the places its log will go, and agents waiting to start.
const start = drawing(
  'figure',
  [-3.7, -4.6, 17.1, 10],
  path('sheet', area([-0.5, -0.5], 8, 8)),
  block('is-paper', [0, 0], [7, 3, 0.9]),
  words('is-large', [0.65, 1.9, 0.9], '# Your job'),
  ...[4, 5.25, 6.5].map((y, i) => block('is-absent', [0, y], [[5.4, 4.2, 6][i] ?? 5, 0.8, 0.4])),
  ...[1, 2.75, 4.5].map((y, order) => agent(order, [-3.6, y], [0.9, 0.9, 0.9])),
)

// Where a link led nowhere: the place for a file, with nothing in it.
const missing = drawing(
  'figure',
  [-2.8, -3.8, 11.8, 7.4],
  path('chain-line', line([-1.7, 5.5], [0.4, 5.5])),
  block('is-absent', [0, 0], [6, 2.6, 0.8]),
  block('is-absent', [0, 3.4], [6, 1, 0.5]),
  block('is-absent', [0, 5], [3.4, 1, 0.5]),
  agent(1, [-2.7, 5]),
)

// A request that got as far as the Worker, and no further.
const unreachable = drawing(
  'figure',
  [-0.2, -8.4, 13.4, 11.7],
  path('chain-line', line([3.4, 1.7], [7.6, 1.7])),
  block('is-absent', [7.6, 0.2], [3, 3, 3]),
  block('is-blue', [0, 0], [3.4, 3.4, 0.7]),
  words('on-blue is-large', [0.5, 1.95, 0.7], 'Worker'),
)

// ---------- the logo ----------

// A file as one block: its brief, an entry of its log, and the newest one, which stops at the corner
// because it's still being written. It's lit as the other blocks are, on the brand's blue.
const mark = `<svg viewBox="0 0 14 16" aria-hidden="true">${[
  /* oxlint-disable design/colours-have-names -- the logo is always on blue, so it never changes */
  ['#ffffff', 'M7 0l7 4-7 4-7-4z'],
  ['#bfcbfa', 'M0 4l7 4v3.4l-7-4zM0 8.4l7 4v1.3l-7-4z'],
  ['#e2e8fd', 'M14 4l-7 4v3.4l7-4zM14 8.4l-7 4v1.3l7-4z'],
  ['#88a1fa', 'M0 10.7l7 4V16l-7-4z'],
  /* oxlint-enable design/colours-have-names */
]
  .map(([fill, d]) => `<path fill="${fill}" d="${d}" />`)
  .join('')}</svg>`

export const figures: Record<string, string> = {
  mark,
  pattern,
  grid: grid('grid'),
  'grid-page': grid('grid-page'),
  model,
  file,
  'tier-read': tier(1),
  'tier-append': tier(2),
  'tier-write': tier(3),
  claims,
  history,
  architecture,
  cube,
  'cube-absent': drawing('cube', [-0.03, -1.53, 1.8, 2.06], block('is-absent', [0, 0], [1, 1, 1])),
  start,
  missing,
  unreachable,
  ...kinds,
  'step-1': step(1),
  'step-2': step(2),
  'step-3': step(3),
  'step-4': step(4),
}
