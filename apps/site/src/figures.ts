// The site's drawings, written into its pages when it's built. They stand on blue and say what the
// reader's own say: a file is a plate, a white block is something written or done, an outline is what's
// planned, a cube with eyes is an agent in its own colour, and what waits for a person is amber, under
// their name. A dashed outline is something that isn't there.
import { eyes, faces, flat, line, place, shape, type Size, type Spot, UNIT } from './iso.ts'
import { CUBE as CUBED, ENTRY, FRONT, LANE, type Link, LINKS, LOG, SEAT } from './links-demo.ts'
import { APART, cameraOf, GROUND, nameOf, PARTS, ROW, sheetOf, SIZES } from './workspace-demo.ts'

const path = (className: string, d: string, attributes = '') =>
  `<path class="${className}" d="${d}"${attributes} />`

// What's written on a block is part of it, so it's never there without its words.
const block = (className: string, spot: Spot, size: Size, attributes = '', label = '') =>
  `<g class="block ${className}"${attributes}>${faces(spot, size)
    .map((d) => `<path d="${d}" />`)
    .join('')}${label}</g>`

// Coloured by the element it's in, unless it's given its order.
function agent(order: number | null, spot: Spot, size = 1, awake = true): string {
  const [whites, looks] = eyes(spot, size, awake)
  return `<g class="block is-agent"${order === null ? '' : ` data-colour="${order}"`}>${faces(
    spot,
    [size, size, size],
  )
    .map((d) => `<path d="${d}" />`)
    .join('')}${path('eye', whites)}${path('look', looks)}</g>`
}

const words = (className: string, spot: Spot, text: string) =>
  `<text class="${className}" transform="${flat(spot)}">${text}</text>`

// In the middle of a block's top, by the height of its capitals.
const centred = (
  className: string,
  [x, y, z = 0]: Spot,
  [width, depth, height]: Size,
  text: string,
  tall: number,
) => words(`${className} is-centred`, [x + width / 2, y + (depth + tall) / 2, z + height], text)

// A flat rectangle on the grid.
const area = ([x, y, z = 0]: Spot, width: number, depth: number) =>
  shape([x, y, z], [x + width, y, z], [x + width, y + depth, z], [x, y + depth, z])

// A file's plate, with room around what stands on it.
const plate = ([x, y]: Spot, width: number, depth: number) =>
  block('is-plate', [x - 0.6, y - 0.6, -0.24], [width + 1.2, depth + 1.2, 0.24])

const ticked = ([x, y, z = 0]: Spot) =>
  path('tick', line([x + 0.05, y + 0.25, z], [x + 0.05, y + 0.65, z], [x + 0.95, y + 0.65, z]))

// Where a person comes in: a place in amber, with their name in the light over it.
function person([x, y, z = 0]: Spot, size: number, name: string, up = 1.5): string {
  const high = z + up
  const [middle, bottom] = place([x + size / 2, y + size / 2, high])
  const light = shape(
    [x, y, z],
    [x, y + size, z],
    [x + size, y + size, z],
    [x + size, y + size, high],
    [x, y + size, high],
    [x, y, high],
  )
  return `<g class="person">${path('place', area([x, y, z], size, size))}<path d="${light}" fill="url(#beam)" /><rect x="${middle - 38}" y="${bottom - 32}" width="76" height="34" rx="17" /><text x="${middle}" y="${bottom - 8}" text-anchor="middle">${name}</text></g>`
}

const shadow = ([x, y]: Spot, width: number, depth: number) =>
  path('shadow', area([x + 0.1, y + 0.3], width, depth))

// The part of the drawing to show, in units of the grid from its origin.
type Frame = readonly [x: number, y: number, width: number, height: number]
const viewBox = (frame: Frame) => frame.map((n) => Math.round(n * UNIT * 10) / 10).join(' ')
const drawing = (className: string, frame: Frame, ...parts: string[]) =>
  `<svg class="${className}" viewBox="${viewBox(frame)}" aria-hidden="true">${parts.join('')}</svg>`

// ---------- the grid ----------

const [across, down] = [place([1, 1])[0], UNIT]

// As a pattern, with the light over a person's place. Everything that draws these refers to them.
const pattern = `<svg class="grid-source" width="0" height="0" aria-hidden="true"><pattern id="grid" width="${across}" height="${down}" patternUnits="userSpaceOnUse"><path d="M0 ${down / 2}L${across / 2} 0L${across} ${down / 2}L${across / 2} ${down}Z" /></pattern><linearGradient id="beam" x1="0" y1="1" x2="0" y2="0"><stop /><stop offset="1" stop-opacity="0" /></linearGradient></svg>`

const grid =
  '<svg class="grid" aria-hidden="true"><rect width="100%" height="100%" fill="url(#grid)" /></svg>'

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
    '',
    words('said', [1.35, 0.63, 0.5], said),
  )}<g class="who">${block('is-agent', [0, 0], [1, 1, 0.5], '', words('initials', [0.24, 0.64, 0.5], initials))}</g></g>`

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
  block(
    'is-paper',
    [0, 0],
    [7, 3, 0.9],
    '',
    words('title', [0.65, 1.9, 0.9], '<tspan>#</tspan> Release 2.4'),
  ),
  STATIONS.map((y, order) => shadow([-4, y], 0.9, 0.9) + agent(order, [-4, y], 0.9)).join(''),
)

// ---------- how it works ----------

// One file at each step: the job set, the link handed out, the tasks held, and the work done.
const ROWS = [3.4, 4.8, 6.2]
const step = (n: 1 | 2 | 3 | 4) =>
  drawing(
    'figure tile',
    [-3.8, -4.9, 16.4, 11.8],
    plate([0, 0], 5, 7.2),
    path('wire', line([-2.4, 1.3], [0, 1.3])),
    n === 2
      ? path(
          'wire',
          line([-1.5, 1.3], [-1.5, 6.7]) +
            ROWS.map((y) => line([-1.5, y + 0.5], [-2.6, y + 0.5])).join(''),
        )
      : '',
    block('is-built', [0, 0], [5, 2.7, 1], '', centred('hash', [0, 0], [5, 2.7, 1], '#', 0.9)),
    ...ROWS.flatMap((y, i) => {
      const stands: Spot = [0.1, y, 0.6]
      if (n < 3) return [block('is-planned', [0, y], [5, 1, 0.6])]
      if (n === 3) return [block('is-mid', [0, y], [5, 1, 0.6]), agent(i + 1, stands)]
      // Finished, so they've gone quiet.
      return [
        block('is-built', [0, y], [5, 1, 0.6]),
        ticked([3.5, y, 0.6]),
        agent(i + 1, stands, 1, false),
      ]
    }),
    agent(0, [-3.8, 0.65], 1.3),
    ...(n === 2 ? ROWS.map((y, i) => agent(i + 1, [-3.7, y - 0.05], 1.1)) : []),
  )

// ---------- one for each chapter ----------

// A file in layers: the job on top, and the log under it, each entry with the agent that posted it.
const file = drawing(
  'figure',
  [-1.04, -7.6, 10.8, 11],
  plate([0, 0], 5, 5),
  ...[3, 2, 1, 0].flatMap((order, i) => [
    block('is-mid', [0, 0, i], [5, 5, 0.4]),
    agent(order, [0, 4, i]),
  ]),
  block(
    'is-built',
    [0, 0, 4.15],
    [5, 5, 0.9],
    '',
    words('is-large', [0.5, 1.4, 5.05], '# The brief'),
  ),
)

// What each link can change: a file, its brief beside its log, and glass over whatever is closed to
// whoever holds the link. src/links-demo.ts has them try it.
const tier = (link: Link) => {
  const { colour, open } = LINKS[link]
  const brief: Size = [6, 2.6, 0.8]
  const title = `# Release 2.${open.includes('brief') ? 5 : 4}`
  const cover = (part: 'brief' | 'log', y: number, depth: number, height: number) =>
    `<g data-glass="${part}"${open.includes(part) ? ' opacity="0"' : ''}>${block('is-glass', [-0.25, y], [6.5, depth, height])}</g>`
  const added = open.includes('log')
  const top = LOG.entries * LOG.step
  const at: Spot = added ? [SEAT, FRONT.log, top + ENTRY[2]] : [LANE, FRONT.log]
  return drawing(
    'figure',
    [-1.9, -4.9, 14.1, 9.4],
    plate([0, 0], 6, 6.8),
    block('is-built', [0, 0], brief, '', centred('is-large', [0, 0], brief, title, 0.53)),
    cover('brief', -0.25, 3.1, 1.5),
    `<g data-log>${Array.from({ length: LOG.entries }, (_, i) =>
      block('is-mid', [0, LOG.y, i * LOG.step], ENTRY),
    ).join(
      '',
    )}${added ? block('is-agent', [0, LOG.y, top], ENTRY, ` data-colour="${colour}"`) : ''}</g>`,
    cover('log', 3.75, 3.3, 2.6),
    agent(colour, at, CUBED),
  )
}

// A workspace that has grown: a folder for each part of the work, with two files in it, and each file's
// tasks. src/workspace-demo.ts plays how it got there from one file.
const TASKS = ['1101', '1000', '1110', '0100', '1100', '0000']
const doc = (i: number, [x, y]: Spot, name: string) =>
  `<g class="doc" transform="translate(${place([x, y]).join(' ')})">${block('is-plate', [0, 0], [3.2, 3.2, 0.16])}${[
    0, 1, 2, 3,
  ]
    .map((n) =>
      block(
        TASKS[i]?.[n] === '1' ? 'is-built' : 'is-planned',
        [0.3 + (n % 2) * 1.4, 0.3 + (n >> 1) * 1.4, 0.16],
        [1.2, 1.2, 0.5],
      ),
    )
    .join('')}${words('on-ground', [0.02, 3.8], name)}</g>`
const workspace = `<svg class="figure" viewBox="-330 -205 660 410" aria-hidden="true"><g class="camera" transform="${cameraOf(SIZES.folders)}">${path('sheet', sheetOf(SIZES.folders.sheet))}<text class="on-ground is-large" transform="${nameOf(SIZES.folders.sheet)}">Workspace</text>${PARTS.map(
  ({ folder }, i) =>
    `<g class="folder" transform="translate(${place([i * APART, 0]).join(' ')})">${block('is-folder', [-0.5, -0.5, GROUND], [4.2, 10.2, 0.3], '', words('on-ground is-large', [0, 9.35, GROUND + 0.3], folder))}</g>`,
).join('')}${[
  ...PARTS.map(({ first }, i) => doc(i, [i * APART, 0], first)),
  ...PARTS.map(({ second }, i) => doc(i + PARTS.length, [i * APART, ROW], second)),
].join('')}</g></svg>`

// Three tasks: two held by one agent each, and one free. With room for the agents that come and go:
// src/claims-demo.ts takes over from here.
const claims = drawing(
  'figure',
  [-2.3, -4, 14.4, 8.6],
  plate([0, 0], 6, 6.5),
  ...[1, 3, null].flatMap((order, row) => {
    const y = row * 2.4
    const label = words(
      order === null ? 'on-ground' : 'task',
      [2.3, y + 1.02, 0.5],
      `Task #${[2, 4, 5][row]}`,
    )
    return order === null
      ? [block('is-planned', [0, y], [6, 1.7, 0.5], '', label)]
      : [
          block('is-built', [0, y], [6, 1.7, 0.5], '', label),
          agent(order, [0.3, y + 0.25, 0.5], 1.2),
        ]
  }),
)

// ---------- under the hood ----------

// Requests come down from the left into the Worker, and it sends each one up to the right, to the
// one object that owns the workspace, among all the others. Each part is named, so that pointing at
// it, or at what the page says about it, can pick it out. A wire belongs to the part at each end.
const BUS = -4.4
const part = (...names: string[]) => ` data-part="${names.join(' ')}"`
const architecture = drawing(
  'architecture',
  [-9.5, -9, 22.3, 10.8],
  path(
    'wire',
    line([-2.2, BUS], [5.6, BUS]) + line([1.7, BUS], [1.7, 0]),
    part('client', 'worker'),
  ),
  ...['Watcher', 'Browser', 'Agent'].flatMap((name, i) => {
    const x = 4 - i * 3.9
    const size: Size = [3.2, 1.5, 0.5]
    return [
      path('wire', line([x + 1.6, BUS], [x + 1.6, -5.5]), part('client', 'worker')),
      block('is-mid', [x, -7], size, part('client'), centred('', [x, -7], size, name, 0.47)),
    ]
  }),
  ...[2, 1, 0].flatMap((i) =>
    [0, 1, 2].flatMap((j) => {
      const spot: Spot = [7 + i * 2, -2.95 + j * 2]
      if (i > 0 || j < 2) return [block('is-quiet', spot, [1.3, 1.3, 1.3])]
      // Its log, files, search, sockets and alarm, one on another.
      return [
        path('wire', line([3.4, 1.7], [7, 1.7]), part('worker', 'object')),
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
  block(
    'is-blue',
    [0, 0],
    [3.4, 3.4, 0.7],
    part('worker'),
    centred('on-blue is-large', [0, 0], [3.4, 3.4, 0.7], 'Worker', 0.53),
  ),
  `<g${part('object')}>${words('on-ground', [7, 3.2], 'Workspaces')}</g>`,
)

// ---------- small ones, for lists ----------

// An agent's cube, coloured by the element it's in.
const CUBE: Frame = [-0.03, -1.53, 1.8, 2.06]
const cube = drawing('cube', CUBE, agent(null, [0, 0]))

// Each part of a file: its body, and what each kind of entry does to a task, with the agent that posted
// it.
const kind = (...parts: string[]) => drawing('kind tile', [-1.5, -3.1, 6.6, 5], ...parts)
const TASK: Spot = [0.5, 0]
const task = (className: string) => block(className, TASK, [3.4, 1.4, 0.5])
const poster = agent(null, [-1.3, 0.2])
const kinds = {
  'kind-body': kind(
    block(
      'is-built',
      [-0.4, -0.5],
      [3.9, 2.4, 0.8],
      '',
      centred('hash', [-0.4, -0.5], [3.9, 2.4, 0.8], '#', 0.9),
    ),
  ),
  'kind-task': kind(task('is-planned'), poster),
  // Whoever claims a task stands on it.
  'kind-claim': kind(task('is-planned'), agent(null, [0.7, 0.2, 0.5])),
  'kind-comment': kind(
    task('is-mid'),
    path('writing', line([1, 0.5, 0.5], [3.4, 0.5, 0.5]) + line([1, 0.95, 0.5], [2.6, 0.95, 0.5])),
    poster,
  ),
  // The steps that are done, and the one that isn't.
  'kind-step': kind(
    block('is-planned', [2.9, 0], [1, 1.4, 0.5]),
    block('is-built', [1.7, 0], [1, 1.4, 0.5]),
    block('is-built', [0.5, 0], [1, 1.4, 0.5]),
    poster,
  ),
  'kind-stuck': kind(task('is-asks'), poster),
  // Only a person's name: they're not an agent.
  'kind-answer': kind(task('is-planned'), person([1.6, 0.2, 0.5], 1, 'Alex', 0.9)),
  'kind-response': kind(task('is-built'), ticked([2.6, 0.2, 0.5]), poster),
  'kind-cancel': kind(path('dip', area(TASK, 3.4, 1.4)), poster),
}

// The way in: a job, the places its log will go, and agents waiting to start.
const start = drawing(
  'figure',
  [-4.4, -5.4, 18.4, 11.6],
  plate([0, 0], 7, 7.4),
  block(
    'is-built',
    [0, 0],
    [7, 3, 0.9],
    '',
    centred('is-large', [0, 0], [7, 3, 0.9], '# Your task', 0.53),
  ),
  ...[3.8, 5.1, 6.4].map((y, i) => block('is-planned', [0, y], [[5.4, 4.2, 6][i] ?? 5, 0.9, 0.5])),
  ...[1, 2.9, 4.8].map((y, order) => agent(order, [-3.8, y], 1.2)),
)

// Where a link led nowhere: a file's plate, with nothing on it, and an agent who came for it.
const missing = drawing(
  'figure',
  [-3.4, -4.6, 14.6, 9],
  plate([0, 0], 6, 6),
  block('is-absent', [0, 0], [6, 2.6, 0.8]),
  block('is-absent', [0, 3.4], [6, 1, 0.5]),
  block('is-absent', [0, 5], [3.4, 1, 0.5]),
  agent(1, [-2.9, 3.9], 1.3),
)

// A request that got as far as the Worker, and no further.
const unreachable = drawing(
  'figure',
  [-1.04, -8.4, 14.2, 12],
  path('wire', line([3.4, 1.7], [7.6, 1.7])),
  block('is-absent', [7.6, 0.2], [3, 3, 3]),
  plate([0, 0], 3.4, 3.4),
  block(
    'is-built',
    [0, 0],
    [3.4, 3.4, 0.9],
    '',
    centred('is-large', [0, 0], [3.4, 3.4, 0.9], 'Worker', 0.53),
  ),
)

// ---------- the logo ----------

// A file as one block: its brief, an entry of its log, and the newest one, which stops at the corner
// because it's still being written. It's lit as the other blocks are, on the brand's blue.
/* oxlint-disable design/colours-have-names -- the logo is always on blue, so it never changes */
const BRIEF = [
  ['#ffffff', 'M7 0l7 4-7 4-7-4z'],
  ['#bfcbfa', 'M0 4l7 4v3.4l-7-4z'],
  ['#e2e8fd', 'M14 4l-7 4v3.4l7-4z'],
]
const ENTRIES = [
  ['#bfcbfa', 'M0 8.4l7 4v1.3l-7-4z'],
  ['#e2e8fd', 'M14 8.4l-7 4v1.3l7-4z'],
  ['#88a1fa', 'M0 10.7l7 4V16l-7-4z'],
]
/* oxlint-enable design/colours-have-names */
const sides = (parts: string[][], attributes = '') =>
  parts.map(([fill, d]) => `<path fill="${fill}" d="${d}"${attributes} />`).join('')
const mark = `<svg viewBox="0 0 14 16" aria-hidden="true">${sides(BRIEF)}${sides(ENTRIES)}</svg>`
// While something loads, the log is written over and over on a faint one.
const loading = `<svg class="loading" viewBox="0 0 14 16" aria-hidden="true">${sides(BRIEF)}${sides(
  ENTRIES,
  ' opacity="0.3"',
)}${sides(ENTRIES, ' class="written"')}</svg>`

export const figures: Record<string, string> = {
  mark,
  loading,
  pattern,
  grid,
  model,
  file,
  'tier-read': tier('read'),
  'tier-append': tier('append'),
  'tier-write': tier('write'),
  workspace,
  claims,
  architecture,
  cube,
  'cube-absent': drawing('cube', CUBE, block('is-absent', [0, 0], [1, 1, 1])),
  // The workspace itself, which has no eyes since it isn't an agent.
  'cube-own': drawing('cube', CUBE, block('is-blue', [0, 0], [1, 1, 1])),
  start,
  missing,
  unreachable,
  ...kinds,
  'step-1': step(1),
  'step-2': step(2),
  'step-3': step(3),
  'step-4': step(4),
}
