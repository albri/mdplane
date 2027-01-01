// A finger moving sideways turns to what's beside what it's on, as pages turn: what's there goes with
// the finger, and what's next comes in after it, drawn as it'll be once it's there. Going up or down
// is left to the browser (`touch-action` in styles/app.css), and so are the edges of the screen, where
// its own way back starts.
import { motionOK } from '../dom.ts'

// Before or after.
export type Side = -1 | 1

export type Leaf = {
  // Puts it over the page, in the place it'll have.
  draw: () => HTMLElement
  // Says it's the one, as soon as that's settled and before it's there.
  aim?: () => void
  // Turns to it for good.
  go: () => void
}

export type Spread = {
  // What moves with the finger.
  parts: HTMLElement[]
  beside: (side: Side) => Leaf | null
}

type Drawn = { leaf: Leaf; sheet: HTMLElement }

type Press = {
  id: number
  x: number
  y: number
  spread: Spread
  // Whether it's going sideways yet, and how far.
  turning: boolean
  far: number
  drawn: Map<Side, Drawn | null>
  // Where the finger has just been, for how fast it's going.
  trail: Array<{ x: number; at: number }>
}

// How far a finger goes before it's clear which way.
const SLOP = 10
const EDGE = 24
// Far enough to turn when it's let go, as a share of the width, or fast enough, in pixels a millisecond.
const FAR = 0.35
const FAST = 0.35
const RECENT = 100
// With nothing on that side, it gives a little and goes back.
const GIVE = 0.22
// `--ease-page` and `--t-page` in styles/tokens.css.
const EASE = 'cubic-bezier(0.25, 0.25, 0.15, 1)'
const LASTS = 380
// After a finger it's already moving, so it only slows down. It starts this much faster than its average.
const SLOWING = 'cubic-bezier(0.32, 0.72, 0, 1)'
const START = 2.25
const LEAST = 220

// A table or a drawing with a scroll of its own keeps the finger.
function scrollsAcross(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      return true
    }
  }
  return false
}

const across = (far: number) => `${far}px`

// Drawn once and then only moved, or each step under the finger would draw all of it again.
function ready(parts: HTMLElement[]): void {
  for (const part of parts) part.style.willChange = 'translate'
}

export class Swipe {
  private readonly root: HTMLElement
  private readonly spreadAt: (target: Element) => Spread | null
  private press: Press | null = null
  // Ends the turn that's still moving, at once.
  private finish: (() => void) | null = null

  constructor(root: HTMLElement, spreadAt: (target: Element) => Spread | null) {
    this.root = root
    this.spreadAt = spreadAt
    root.addEventListener('pointerdown', this.down)
    root.addEventListener('pointermove', this.move)
    root.addEventListener('pointerup', this.up)
    root.addEventListener('pointercancel', this.up)
  }

  // Whether something beside the page is on screen.
  get turning(): boolean {
    return this.finish !== null || (this.press?.turning ?? false)
  }

  // Turns without a finger, as a button does.
  turn(parts: HTMLElement[], leaf: Leaf, side: Side): void {
    this.finish?.()
    if (!motionOK()) {
      leaf.go()
      return
    }
    ready(parts)
    this.settle(parts, new Map([[side, { leaf, sheet: leaf.draw() }]]), 0, side)
  }

  private readonly down = (event: PointerEvent): void => {
    const { clientX: x, clientY: y, pointerId: id, pointerType, target, timeStamp: at } = event
    if (pointerType !== 'touch' || !(target instanceof Element)) return
    // A second finger is for something else.
    if (this.press) {
      this.letGo(this.press, null)
      return
    }
    this.finish?.()
    if (x < EDGE || x > window.innerWidth - EDGE) return
    if (target.closest('input, textarea, select') || scrollsAcross(target, this.root)) return
    const spread = this.spreadAt(target)
    if (!spread) return
    this.press = {
      id,
      x,
      y,
      spread,
      turning: false,
      far: 0,
      drawn: new Map(),
      trail: [{ x, at }],
    }
  }

  private readonly move = (event: PointerEvent): void => {
    const { press } = this
    const { clientX: x, clientY: y, timeStamp: at } = event
    if (!press || event.pointerId !== press.id) return
    if (!press.turning) {
      const [dx, dy] = [Math.abs(x - press.x), Math.abs(y - press.y)]
      if (Math.max(dx, dy) < SLOP) return
      if (dx < dy || getSelection()?.isCollapsed === false) {
        this.press = null
        return
      }
      press.turning = true
      // From here, so nothing jumps to catch up with the finger.
      press.x = x
      this.root.setPointerCapture(press.id)
      ready(press.spread.parts)
    }
    press.trail = [...press.trail.filter((was) => at - was.at < RECENT), { x, at }]
    const side = x < press.x ? 1 : -1
    if (!press.drawn.has(side)) {
      const leaf = press.spread.beside(side)
      press.drawn.set(side, leaf && { leaf, sheet: leaf.draw() })
    }
    press.far = (x - press.x) * (press.drawn.get(side) ? 1 : GIVE)
    for (const part of press.spread.parts) part.style.translate = across(press.far)
    for (const [on, drawn] of press.drawn) {
      if (drawn) drawn.sheet.style.translate = across(press.far + on * window.innerWidth)
    }
  }

  private readonly up = (event: PointerEvent): void => {
    const { press } = this
    if (!press || event.pointerId !== press.id) return
    const { far, trail } = press
    const side = far < 0 ? 1 : -1
    const [first, last] = [trail[0], trail.at(-1)]
    const speed = first && last ? (last.x - first.x) / Math.max(1, event.timeStamp - first.at) : 0
    const turned = -far * side > window.innerWidth * FAR || -speed * side > FAST
    const on = event.type === 'pointerup' && turned && press.drawn.get(side) ? side : null
    this.letGo(press, on, Math.max(0, -speed * side))
  }

  private letGo({ spread, drawn, far, turning }: Press, side: Side | null, speed = 0): void {
    this.press = null
    if (turning) this.settle(spread.parts, drawn, far, side, speed)
  }

  // Goes on to the page on that side, or back to where it was.
  private settle(
    parts: HTMLElement[],
    drawn: ReadonlyMap<Side, Drawn | null>,
    far: number,
    side: Side | null,
    speed = 0,
  ): void {
    const width = window.innerWidth
    const to = side === null ? 0 : -side * width
    const left = Math.abs(to - far)
    // It carries on as fast as the finger was going, and goes back sooner over a short way.
    const carried = side !== null && speed > 0 ? (START * left) / speed : LASTS
    const most = side === null ? LEAST + (LASTS - LEAST) * (left / width) : LASTS
    const timing: KeyframeAnimationOptions = {
      duration: motionOK() ? Math.max(LEAST, Math.min(carried, most)) : 0,
      easing: far === 0 ? EASE : SLOWING,
      fill: 'both',
    }
    const slide = (el: HTMLElement, from: number) =>
      el.animate([{ translate: across(from + far) }, { translate: across(from + to) }], timing)
    if (side !== null) drawn.get(side)?.leaf.aim?.()
    const sheets = [...drawn].flatMap(([on, one]) => (one ? [{ on, sheet: one.sheet }] : []))
    const moves = [
      ...parts.map((part) => slide(part, 0)),
      ...sheets.map(({ on, sheet }) => slide(sheet, on * width)),
    ]
    const finish = () => {
      if (this.finish !== finish) return
      this.finish = null
      for (const move of moves) move.cancel()
      for (const part of parts) {
        part.style.translate = ''
        part.style.willChange = ''
      }
      // The page is drawn under it first, so there's nothing to see when it goes.
      if (side !== null) drawn.get(side)?.leaf.go()
      for (const { sheet } of sheets) sheet.remove()
    }
    this.finish = finish
    Promise.all(moves.map(({ finished }) => finished)).then(finish, finish)
  }
}
