// The landing page's pictures act out how things work. Each is a play: what happens, one thing after
// another. A play waits for a frame at each yield, and gets the milliseconds that have gone by, so the
// page runs one on the screen's frames and the film in video/ on its own.
import { motionOK } from './dom.ts'

export type Play = Generator<undefined, void, number>

// Goes from 0 to 1 in a time.
export function* over(ms: number, step: (k: number) => void = () => {}): Play {
  for (let gone = 0; gone < ms;) {
    gone += yield
    step(Math.min(1, gone / ms))
  }
}

// All at once, until the last is done.
export function* all(...plays: Play[]): Play {
  let left = plays.filter((play) => !play.next(0).done)
  while (left.length > 0) {
    const ms = yield
    left = left.filter((play) => !play.next(ms).done)
  }
}

export function* later(ms: number, play: Play): Play {
  yield* over(ms)
  yield* play
}

// Someone who presses a button shouldn't have to wait long for what was already playing.
const HURRY = 4

// Plays one thing at a time. A picture's opening plays once, by itself, when all of the picture is in
// view, and those that come into view together play together. What people press for hurries whatever
// is playing. Only one press waits, so pressing again and again doesn't leave more to sit through.
export class Director {
  private readonly queue: Array<{ play: Play; pressed: boolean }> = []
  private readonly openings = new Map<Element, () => Play>()
  private readonly seen = new IntersectionObserver(
    (entries) =>
      this.open(entries.flatMap(({ isIntersecting, target }) => (isIntersecting ? [target] : []))),
    { threshold: 0.95 },
  )

  show(picture: Element, opening: () => Play): void {
    this.openings.set(picture, opening)
    // Without motion, it's how it ends up from the start.
    if (motionOK()) this.seen.observe(picture)
    else this.open([picture])
  }

  press(picture: Element, play: () => Play): void {
    this.open([picture])
    if (!this.waiting) this.add(play(), true)
  }

  private get waiting(): boolean {
    return this.queue.slice(1).some(({ pressed }) => pressed)
  }

  private open(pictures: Element[]): void {
    const plays: Play[] = []
    for (const picture of pictures) {
      const opening = this.openings.get(picture)
      this.openings.delete(picture)
      this.seen.unobserve(picture)
      if (opening) plays.push(opening())
    }
    if (plays.length > 0) this.add(all(...plays), false)
  }

  private add(play: Play, pressed: boolean): void {
    this.queue.push({ play, pressed })
    if (this.queue.length > 1) return
    let last: number | null = null
    const next = (now: number) => {
      const [first] = this.queue
      if (!first) return
      const gone = Math.min(50, now - (last ?? now))
      last = now
      const ms = motionOK() ? gone * (this.waiting ? HURRY : 1) : Infinity
      if (first.play.next(ms).done) this.queue.shift()
      if (motionOK()) requestAnimationFrame(next)
      else next(now)
    }
    next(performance.now())
  }
}
