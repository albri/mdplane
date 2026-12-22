// How the reader moves when its log grows: cards along their column or across to another one, and
// new cards and messages into place.
import type { Entry } from '@mdplane/contract/core'
import { $$, motionOK } from '../dom.ts'

const EASE = 'cubic-bezier(0.2, 0.7, 0.1, 1)'
const SLIDE = { duration: 320, easing: EASE }
const CROSS = { duration: 560, easing: EASE }
const RISE: Keyframe[] = [{ opacity: 0, transform: 'translateY(8px)' }, {}]

type Place = {
  rect: DOMRect
  column: Element
  // How far down its column the card is. The whole board can move, as when the details open above
  // it on a phone, and that's no reason for its cards to.
  top: number
  // Whether any of it shows in its column, which clips the cards scrolled out of it.
  shown: boolean
}
export type Places = Map<string, Place>

function placeOf(card: HTMLElement): Place | null {
  const column = card.closest('.cards')
  if (!column) return null
  const rect = card.getBoundingClientRect()
  const view = column.getBoundingClientRect()
  const shown = rect.width > 0 && rect.bottom > view.top && rect.top < view.bottom
  return { rect, column, top: rect.top - view.top, shown }
}

// Where each card is before a draw, by its task.
export function placesIn(root: HTMLElement): Places {
  const places: Places = new Map()
  if (!motionOK()) return places
  for (const card of $$('.card', root)) {
    const place = placeOf(card)
    if (place) places.set(card.dataset.task ?? '', place)
  }
  return places
}

export function moveFrom(before: Places, root: HTMLElement): void {
  if (before.size === 0) return
  for (const card of $$('.card', root)) {
    const was = before.get(card.dataset.task ?? '')
    const is = placeOf(card)
    if (!was || !is?.shown) continue
    if (was.column === is.column) {
      const y = was.top - is.top
      if (Math.abs(y) >= 1) {
        card.animate([{ transform: `translateY(${y}px)` }, { transform: 'none' }], SLIDE)
      }
    } else if (was.shown) {
      cross(card, was.rect, is.rect)
    }
  }
}

// Each column clips its own cards, so one that changes column crosses the gap as a copy on top of
// the page while the card itself waits, unseen, where the copy lands.
function cross(card: HTMLElement, from: DOMRect, to: DOMRect): void {
  const copy = card.cloneNode(true)
  if (!(copy instanceof HTMLElement)) return
  copy.classList.add('is-crossing')
  copy.inert = true
  copy.removeAttribute('data-task')
  Object.assign(copy.style, {
    left: `${to.left}px`,
    top: `${to.top}px`,
    width: `${to.width}px`,
    // The reader sets this by its own width, which the copy is outside of.
    padding: getComputedStyle(card).padding,
  })
  document.body.append(copy)
  card.animate([{ visibility: 'hidden' }, { visibility: 'hidden' }], CROSS)
  const flight = copy.animate(
    [
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` },
      { transform: 'none' },
    ],
    CROSS,
  )
  flight.onfinish = () => copy.remove()
}

// Brings in what has just arrived. A new task's card and a new message rise into place, and the card
// of a task that's been posted on is pointed out in its column's colour.
export function arrive(entries: Entry[], root: HTMLElement): void {
  if (!motionOK()) return
  for (const { seq, ref } of entries) {
    for (const row of $$(`.card[data-task="${seq}"], [data-seq="${seq}"]`, root)) {
      row.animate(RISE, SLIDE)
    }
    root
      .querySelector(`.card[data-task="${ref ?? seq}"]`)
      ?.animate([{ backgroundColor: 'color-mix(in srgb, var(--dot) 22%, var(--page))' }, {}], {
        duration: 2400,
        easing: 'ease-out',
      })
  }
}
