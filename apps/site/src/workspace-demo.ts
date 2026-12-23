// The workspace demo: one file, which becomes a file for each part of the work, and then a folder for
// each part. src/figures.ts draws how it ends, and this plays how it got there.
import { $as, motionOK } from './dom.ts'
import { flat, place, shape } from './iso.ts'
import { all, type Director, later, over, type Play } from './play.ts'

interface Spots {
  // The ground everything is on, and how big it's drawn.
  sheet: readonly [left: number, back: number, right: number, front: number]
  scale: number
  middle: readonly [x: number, y: number]
}
export const SIZES: Record<'file' | 'files' | 'folders', Spots> = {
  file: { sheet: [-1.2, -1.2, 4.4, 5.4], scale: 0.95, middle: [1.6, 2] },
  files: { sheet: [-1.5, -1.5, 14.7, 5.9], scale: 0.66, middle: [6.6, 2.2] },
  folders: { sheet: [-1.5, -1.5, 14.7, 11.9], scale: 0.62, middle: [6.6, 5.2] },
}
// Three parts, and what each is called as it grows.
export const PARTS = [
  { folder: 'api/', first: 'cards.md', second: 'limits.md', file: 'api.md' },
  { folder: 'web/', first: 'cart.md', second: 'account.md', file: 'web.md' },
  { folder: 'app/', first: 'ios.md', second: 'android.md', file: 'app.md' },
] as const
export const APART = 5
export const [ROW, GROUND] = [4.5, -0.35]

export const sheetOf = ([left, back, right, front]: Spots['sheet']) =>
  shape([left, back, GROUND], [right, back, GROUND], [right, front, GROUND], [left, front, GROUND])
export const cameraOf = ({ scale, middle: [x, y] }: Spots) => {
  const [across, down] = place([x, y])
  return `scale(${scale}) translate(${-across} ${-down})`
}
export const nameOf = ([left, , , front]: Spots['sheet']) =>
  flat([left + 0.35, front - 0.45, GROUND])

const mix = (a: number, b: number, k: number) => a + (b - a) * k
const slow = (k: number) => 1 - (1 - k) ** 3

function put(el: Element, x: number, y: number, z: number, shown: number): void {
  el.setAttribute('transform', `translate(${place([x, y, z]).join(' ')})`)
  el.setAttribute('opacity', String(shown))
}

// From where it was split off to its own place, in a hop.
function* part(el: Element, from: readonly number[], to: readonly number[]): Play {
  const [x = 0, y = 0] = from
  const [u = 0, v = 0] = to
  yield* over(700, (k) => {
    put(el, mix(x, u, slow(k)), mix(y, v, slow(k)), 3.6 * k * (1 - k), Math.min(1, 3 * k))
  })
}

export function growth(picture: SVGSVGElement): () => Play {
  const camera = $as(SVGGElement, '.camera', picture)
  const sheet = $as(SVGPathElement, '.sheet', picture)
  const title = $as(SVGTextElement, '.sheet + text', picture)
  const folders = Array.from(picture.querySelectorAll('.folder'))
  const files = Array.from(picture.querySelectorAll('.doc'), (el, i) => ({
    el,
    name: $as(SVGTextElement, 'text', el),
    part: i % PARTS.length,
    second: i >= PARTS.length,
  }))
  let at = SIZES.file

  const look = (to: Spots, k: number) => {
    const between = (a: readonly number[], b: readonly number[]) =>
      a.map((n, i) => mix(n, b[i] ?? 0, k))
    const [left = 0, back = 0, right = 0, front = 0] = between(at.sheet, to.sheet)
    const [x = 0, y = 0] = between(at.middle, to.middle)
    const now: Spots = {
      sheet: [left, back, right, front],
      middle: [x, y],
      scale: mix(at.scale, to.scale, k),
    }
    camera.setAttribute('transform', cameraOf(now))
    sheet.setAttribute('d', sheetOf(now.sheet))
    title.setAttribute('transform', nameOf(now.sheet))
  }
  function* pan(to: Spots): Play {
    yield* over(1000, (k) => look(to, slow(k)))
    at = to
  }
  const label = (shown: number) => {
    for (const { name } of files) name.setAttribute('opacity', String(shown))
  }
  function* rename(nameFor: (file: (typeof files)[number]) => string): Play {
    for (const file of files) file.name.textContent = nameFor(file)
    yield* over(240, label)
  }

  for (const { el, part: i, second } of files) put(el, 0, 0, 0, i === 0 && !second ? 1 : 0)
  for (const [i, el] of folders.entries()) put(el, i * APART, 0, -1, 0)
  for (const { name } of files) name.textContent = 'gift-cards.md'
  look(at, 0)

  return function* grow() {
    yield* over(900)
    label(0)
    const firsts = files.filter(({ second }) => !second)
    yield* all(
      pan(SIZES.files),
      ...firsts.slice(1).map(({ el, part: i }) => later(120 * i, part(el, [0, 0], [i * APART, 0]))),
    )
    yield* rename((file) => PARTS[file.part]?.file ?? '')
    yield* over(1500)
    label(0)
    yield* all(
      pan(SIZES.folders),
      ...folders.map((el, i) =>
        later(
          120 * i,
          over(600, (k) => put(el, i * APART, 0, slow(k) - 1, k)),
        ),
      ),
      ...files
        .filter(({ second }) => second)
        .map(({ el, part: i }) => later(300 + 120 * i, part(el, [i * APART, 0], [i * APART, ROW]))),
    )
    yield* rename((file) => PARTS[file.part]?.[file.second ? 'second' : 'first'] ?? '')
  }
}

export function initWorkspaceDemo(director: Director): void {
  // Without motion, it stays as it's drawn.
  if (!motionOK()) return
  const picture = $as(SVGSVGElement, '#workspace .figure')
  director.show(picture, growth(picture))
}
