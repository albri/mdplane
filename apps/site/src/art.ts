// The model at the top of the landing page: a file as a solid, with the agents beside it. When
// the sample session plays an entry on the board below, its agent sends it down the line here and
// into the file's log.
import type { Entry } from '@mdplane/contract/core'
import { motionOK } from './dom.ts'
import { faces, place, type Spot, UNIT } from './iso.ts'
import { titleOf } from './model.ts'

const EASE = 'cubic-bezier(0.5, 0, 0.1, 1)'
// How long an entry takes to reach the file, and then to say what it says.
const TRAVEL = 1000
const GROW = 450
// The most an entry can say, in units of the grid.
const ROOM = 5.3

const shift = (spot: Spot) => ({
  transform: `translate(${place(spot)
    .map((n) => `${n}px`)
    .join(',')})`,
})

// Draws an entry's slab at a width, behind its agent's end of it.
function stretch(line: Element, width: number): void {
  const [shadow, ...slab] = line.querySelectorAll('.shadow, .is-paper path')
  shadow?.setAttribute('d', faces([0.1, 0.3], [1 + width, 1, 0])[2] ?? '')
  faces([1, 0], [width, 1, 0.5]).forEach((d, i) => slab[i]?.setAttribute('d', d))
}

export function post(entry: Entry, order: number): void {
  const log = document.querySelector('#model-log')
  const line = log?.lastElementChild?.cloneNode(true)
  const agent = document.querySelector('#model-agents')?.children[order]
  if (!entry.body || !log || !(line instanceof SVGElement)) return
  if (!(agent instanceof SVGElement)) return
  const said = line.querySelector<SVGTextElement>('.said')
  const who = line.querySelector('.who')
  const initials = line.querySelector('.initials')
  if (!said || !who || !initials) return

  line.dataset.colour = String(order)
  initials.textContent = entry.author.slice(0, 2)
  log.append(line)
  // Its first sentence, or as much of that as fits.
  const words = (titleOf(entry.body).split(/(?<=\.) /, 1)[0] ?? '').split(' ')
  said.textContent = words.join(' ')
  while (said.getComputedTextLength() > ROOM * UNIT) {
    words.pop()
    said.textContent = `${words.join(' ')}…`
  }
  const width = Math.max(2, said.getComputedTextLength() / UNIT + 0.7)
  // The last line that's gone into the file is out of sight.
  while (log.childElementCount > 3) log.firstElementChild?.remove()

  if (!motionOK()) return stretch(line, width)
  stretch(line, 0)
  // From where its agent stands, along the line they share, and into the last row.
  const from = Number(agent.dataset.y) - 6
  agent.animate([{}, { transform: 'translateY(-18px)' }, {}], { duration: 420, easing: 'ease-out' })
  who.animate(
    [[-4, from] as const, [-2, from] as const, [-2, 0] as const, [0, 0] as const].map(shift),
    { duration: TRAVEL, easing: EASE },
  )
  for (const later of line.querySelectorAll('.said, .shadow, .is-paper')) {
    later.animate([{ opacity: 0 }, { opacity: 0 }], TRAVEL)
  }
  said.animate([{ opacity: 0 }, {}], { delay: TRAVEL, duration: GROW, easing: 'ease-in' })
  const start = performance.now() + TRAVEL
  const grow = (now: number) => {
    const t = Math.min(1, Math.max(0, (now - start) / GROW))
    stretch(line, width * (1 - (1 - t) ** 3))
    if (t < 1) requestAnimationFrame(grow)
  }
  requestAnimationFrame(grow)
}
