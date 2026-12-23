// The picture at the top of the landing page: the overview on its own, of the session that plays in
// the reader under it. Everything in it is in that reader too, so this is only for the eye.
import type { Entry } from '@mdplane/contract/core'
import { render } from 'lit-html'
import { Model, type Session, titleOf } from './model.ts'
import type { Audience } from './playback.ts'
import { Overview } from './reader/overview.ts'
import type { Place } from './reader/places.ts'

// Three of the job's files, four tasks each, set out by hand: as much as the eye can take in beside
// the headline. Whatever asks for a person stands where their name covers nothing.
export const PLACES: ReadonlyMap<string, Place> = new Map([
  ['Release the checkout', [0, 0]],
  ['Split a payment between two cards', [1, 0]],
  ['Add a gift card field', [0, 1]],
  ['Fix the total on narrow screens', [1, 1]],

  ['Turn it on everywhere', [4, 0]],
  ['Turn it on for one shop', [3, 0]],
  ['Load test the API', [4, 1]],
  ['Add a switch for gift cards', [3, 1]],

  ['For Alex: should gift cards expire after two years?', [3, 3]],
  ['Issue a card', [4, 3]],
  ['Redeem a card', [3, 4]],
  ['Store gift cards', [4, 4]],
])

export class Hero implements Audience {
  private readonly root: HTMLElement
  private readonly open: (task: number) => void
  private readonly overview = new Overview()
  private model = new Model([])

  // `open` shows a task that someone presses.
  constructor(root: HTMLElement, open: (task: number) => void) {
    this.root = root
    this.open = open
  }

  load(session: Session): void {
    this.model = new Model(session.log)
    this.draw()
  }

  append(entry: Entry): void {
    this.model.add(entry)
    this.draw()
  }

  private draw(): void {
    const { model, open } = this
    const places = new Map<number, Place>()
    const tasks = model.tasks().filter((task) => {
      const place = PLACES.get(titleOf(task.body))
      if (place) places.set(task.seq, place)
      return place
    })
    const show = { model, now: model.now, current: null, open }
    render(this.overview.picture(tasks, show, undefined, places), this.root)
    this.overview.settle(this.root)
  }
}
