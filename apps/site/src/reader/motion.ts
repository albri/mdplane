// How the reader moves when its log grows. A card that's gone to another column slides out of its old
// place and into its new one, the way the work went, and everything around it closes up or makes room
// together. So nothing on the board ever passes over anything else.
import type { Entry } from '@mdplane/contract/core'
import { $$, motionOK } from '../dom.ts'
import type { Box } from './page-box.ts'

const EASE = 'cubic-bezier(0.2, 0.7, 0.1, 1)'
// One after another: out, then the rest moves, then in.
const OUT = { duration: 140, easing: 'ease-in', fill: 'forwards' } as const
const GLIDE = { duration: 300, delay: 100, easing: EASE, fill: 'backwards' } as const
const IN = { duration: 300, delay: 220, easing: EASE, fill: 'backwards' } as const
const APART = 28
const RISE: Keyframe[] = [{ opacity: 0, transform: 'translateY(8px)' }, {}]

// Columns from left to right, which is the way work goes.
const ORDER: Record<string, number> = { open: 0, asks: 1, claimed: 1, done: 2 }

const PARTS = '.card, .col-head, .cards-part, .none, .more-cards'

type Place = {
  part: HTMLElement
  list: HTMLElement | null
  column: string
  // The column and what the task is doing. One that starts doing something else goes to another place
  // among the rest, even in the same column.
  spot: string
  // From the top of the board. The whole board can move, as when the details open above it on a phone,
  // and that's no reason for what's in it to.
  top: number
  left: number
  width: number
}

// Where a scrolled column's rows are, so the ones being read can be put back there.
type Held = { box: Box; rows: Array<{ part: HTMLElement; top: number }> }

export type Places = { parts: Map<string, Place>; held: Held[] }

const topOf = (part: Pick<Box, 'getBoundingClientRect'>) => part.getBoundingClientRect().top

function partsOf(root: HTMLElement): Map<string, Place> {
  const parts = new Map<string, Place>()
  const board = root.querySelector('.board')
  if (!board) return parts
  const from = board.getBoundingClientRect()
  for (const part of $$(PARTS, root)) {
    const column = part.closest<HTMLElement>('.col')?.dataset['column'] ?? ''
    const { task, status } = part.dataset
    const { top, left, width } = part.getBoundingClientRect()
    parts.set(task ?? `${column} ${part.className}`, {
      part,
      list: part.closest<HTMLElement>('.cards'),
      column,
      spot: `${column} ${status}`,
      top: top - from.top,
      left: left - from.left,
      width,
    })
  }
  return parts
}

// Where everything on the board is before a draw. `boxOf` says what scrolls a panel.
export function placesIn(root: HTMLElement, boxOf: (panel: HTMLElement) => Box): Places {
  const held = $$('.board, .board .cards, .board .working', root)
    .map(boxOf)
    .filter(({ scrollTop }) => scrollTop > 0)
    .map((box) => {
      const top = topOf(box)
      const rows = [...box.querySelectorAll<HTMLElement>('.card')]
        .filter((card) => card.getBoundingClientRect().bottom > top)
        .map((part) => ({ part, top: topOf(part) }))
      return { box, rows }
    })
  return { parts: partsOf(root), held }
}

// Moves what a draw has put somewhere else from where it was. `entries` are the ones it drew.
export function moveFrom({ parts, held }: Places, entries: Entry[], root: HTMLElement): void {
  // A row that comes or goes above the ones being read doesn't move them. Safari has no scroll
  // anchoring of its own.
  for (const { box, rows } of held) {
    const row = rows.find(({ part }) => part.isConnected)
    if (row) box.scrollTop += topOf(row.part) - row.top
  }
  if (parts.size === 0 || !motionOK()) return
  const posted = new Set(entries.map(({ seq, ref }) => String(ref ?? seq)))
  for (const [key, is] of partsOf(root)) {
    const was = parts.get(key)
    if (was?.spot === is.spot) {
      glide(was, is)
      if (posted.has(key)) pointOut(is.part)
    } else if (was || posted.has(key)) {
      const back = was && (ORDER[is.column] ?? 0) < (ORDER[was.column] ?? 0)
      const away = back ? -APART : APART
      if (was) leave(was, away)
      is.part.animate([{ opacity: 0, translate: `${-away}px` }, {}], IN)
    }
  }
}

function glide(was: Place, is: Place): void {
  const moved = was.top - is.top
  if (Math.abs(moved) < 1) return
  // It may still be on its way from the last time, and carries on from wherever that is.
  const on = new DOMMatrixReadOnly(getComputedStyle(is.part).transform).m42
  is.part.animate(
    [{ transform: `translateY(${on + moved}px)` }, { transform: 'none' }],
    on === 0 ? GLIDE : { ...GLIDE, delay: 0 },
  )
}

// The card that was in the old column, which the draw took out, goes back for as long as it takes to
// leave.
function leave({ part, list, top, left, width }: Place, away: number): void {
  const row = part.closest('li')
  const board = list?.closest('.board')
  if (part.isConnected || !row || !list || !board) return
  const [from, to] = [board.getBoundingClientRect(), list.getBoundingClientRect()]
  part.removeAttribute('data-task')
  row.inert = true
  Object.assign(row.style, {
    position: 'absolute',
    top: `${top + from.top - to.top + list.scrollTop}px`,
    left: `${left + from.left - to.left}px`,
    width: `${width}px`,
  })
  list.append(row)
  const gone = () => row.remove()
  row.animate([{}, { opacity: 0, translate: `${away}px` }], OUT).finished.then(gone, gone)
}

const pointOut = (card: HTMLElement) =>
  card.animate([{ outline: '3px solid var(--on-ground)' }, { outline: '3px solid transparent' }], {
    duration: 2400,
    easing: 'ease-out',
  })

// Brings in messages that have just arrived.
export function arrive(entries: Entry[], root: HTMLElement): void {
  if (!motionOK()) return
  for (const { seq } of entries) {
    for (const row of $$(`[data-seq="${seq}"]`, root))
      row.animate(RISE, { duration: 320, easing: EASE })
  }
}
