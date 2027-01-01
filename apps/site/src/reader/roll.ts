// A count that changes rolls to its new number, up to more and down to fewer, so it's seen to change
// and which way it went. The numbers it passes are drawn over it (styles/reader.css), and what it says
// is the new one from the start.
import { $$, motionOK } from '../dom.ts'
import { count } from './format.ts'

const COUNTS = '.ov-counts b, .col-head > span, .tabs em'
// However far it goes, it passes no more than this many.
const MOST = 6
// As `--ease-page` in styles/tokens.css, which starts gently enough to follow.
const EASE = 'cubic-bezier(0.25, 0.25, 0.15, 1)'

type Counts = Map<HTMLElement, number>

export const countsIn = (root: HTMLElement): Counts =>
  new Map($$(COUNTS, root).map((part) => [part, Number(part.textContent.replaceAll(/\D/g, ''))]))

// Rolls each that a draw has changed from what it was before.
export function rollFrom(counts: Counts, root: HTMLElement): void {
  if (!motionOK()) return
  for (const [part, to] of countsIn(root)) {
    const from = counts.get(part)
    if (from !== undefined && from !== to) roll(part, from, to)
  }
}

function roll(part: HTMLElement, from: number, to: number): void {
  const steps = Math.min(Math.abs(to - from), MOST)
  const passed = Array.from({ length: steps + 1 }, (_, i) =>
    count(Math.round(from + ((to - from) * i) / steps)),
  )
  const fewer = to < from
  part.dataset['roll'] = (fewer ? passed.toReversed() : passed).join('\n')
  const rolling = part.animate(
    [{ transform: 'none' }, { transform: `translateY(${(-100 * steps) / (steps + 1)}%)` }],
    {
      pseudoElement: '::after',
      duration: 360 + 60 * steps,
      easing: EASE,
      direction: fewer ? 'reverse' : 'normal',
    },
  )
  // One that changes again on the way has a roll of its own, which this one leaves alone.
  const strip = part.dataset['roll']
  rolling.addEventListener('finish', () => {
    if (part.dataset['roll'] === strip) delete part.dataset['roll']
  })
}
