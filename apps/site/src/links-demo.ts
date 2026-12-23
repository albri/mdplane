// The links demo: an agent with each kind of link tries to change the same file. Glass covers what its
// link can't change, so it bounces off that and gets at the rest. They keep in step, so what one can
// do and another can't is seen at once.
import { Agent, make, outline } from './agents.ts'
import { $as } from './dom.ts'
import { faces, place, type Size } from './iso.ts'
import { all, type Director, over, type Play } from './play.ts'

type Part = 'brief' | 'log'

export const LINKS = {
  read: { colour: 2, open: [] as Part[] },
  append: { colour: 1, open: ['log'] as Part[] },
  write: { colour: 0, open: ['brief', 'log'] as Part[] },
}
export type Link = keyof typeof LINKS

// Where the log's entries lie, one on another.
export const LOG = { y: 4, step: 0.42, entries: 3 }
export const ENTRY: Size = [6, 2.8, 0.34]
export const CUBE = 1.3
// Where an agent stands to try each part, and where it gets to.
export const [LANE, SEAT] = [-2.7, 0.5]
export const FRONT: Record<Part, number> = { brief: 0.65, log: 4.75 }
const GLASS = -0.25
const BRIEF = 0.8
const LIFT = 420
// How long each of them has for the brief, whether or not it gets to it.
const TURN = 1900

// Puts the picture back to before anyone had tried, and returns the attempt.
export function trial(picture: SVGSVGElement, link: Link): Play {
  const { colour, open } = LINKS[link]
  const title = $as(SVGTextElement, 'text', picture)
  const log = $as(SVGGElement, '[data-log]', picture)
  const glass = {
    brief: $as(SVGGElement, '[data-glass="brief"]', picture),
    log: $as(SVGGElement, '[data-glass="log"]', picture),
  }
  picture.lastElementChild?.remove()
  log.replaceChildren(...Array.from(log.children).slice(0, LOG.entries))
  title.textContent = '# Release 2.4'
  for (const part of Object.values(glass)) part.setAttribute('opacity', '1')

  const slide = (part: Part, right: number, up: number) =>
    glass[part].setAttribute('transform', `translate(${place([right, 0, up]).join(' ')})`)
  function* lift(part: Part): Play {
    yield* over(LIFT, (k) => {
      slide(part, 0, 2.6 * k)
      glass[part].setAttribute('opacity', String(1 - k))
    })
  }
  function* shake(part: Part): Play {
    yield* over(280, (k) => {
      slide(part, 0.14 * Math.sin(Math.PI * k), 0)
      glass[part].style.setProperty('--hit', String(1 - k))
    })
  }

  const top = LOG.entries * LOG.step
  function* add(): Play {
    const entry = make('g', 'block is-agent')
    entry.setAttribute('data-colour', String(colour))
    entry.append(make('path'), make('path'), make('path'))
    log.append(entry)
    yield* over(300, (k) => {
      outline(entry.children, faces([0, LOG.y, top + 2.4 * (1 - k)], ENTRY))
      entry.setAttribute('opacity', String(k))
    })
  }

  function* bump(who: Agent, part: Part): Play {
    yield* who.hop({ x: GLASS - CUBE, z: 0.5 }, 240, 0.7)
    yield* all(who.recoil({ x: LANE }), shake(part))
    yield* who.land()
  }

  function* tryBrief(who: Agent): Play {
    if (!open.includes('brief')) return yield* bump(who, 'brief')
    yield* who.hop({ x: SEAT, z: BRIEF }, 420, 1.3)
    title.textContent = '# Release 2.5'
    yield* who.land()
    yield* over(500)
    yield* who.hop({ x: LANE, z: 0 }, 340, 1)
    yield* who.land()
  }
  function* tryLog(who: Agent): Play {
    if (!open.includes('log')) return yield* bump(who, 'log')
    yield* add()
    yield* who.hop({ x: SEAT, z: top + ENTRY[2] }, 420, 1.3)
    yield* who.land()
  }

  function* attempt(): Play {
    const who = new Agent(colour, CUBE, [LANE, FRONT.brief])
    picture.append(who.el)
    yield* who.enter()
    yield* all(...open.map(lift), over(LIFT))
    yield* all(tryBrief(who), over(TURN))
    yield* who.hop({ y: FRONT.log }, 380, 0.8)
    yield* who.land()
    yield* tryLog(who)
  }
  return attempt()
}

export function initLinksDemo(director: Director): void {
  for (const link of ['read', 'append', 'write'] as const) {
    const picture = $as(SVGSVGElement, `#tier-${link} .figure`)
    const attempt = trial(picture, link)
    director.show(picture, () => attempt)
  }
}
