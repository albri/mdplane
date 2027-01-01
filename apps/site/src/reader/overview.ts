// The overview: every task the link can see, drawn as blocks on its file's ground. Pointing at one
// names it, and pressing it opens its thread. The same tasks are a list for keyboards and screen
// readers, since a canvas says nothing to either.
import { isUnfinished } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { repeat } from 'lit-html/directives/repeat.js'
import { $$, onPhone } from '../dom.ts'
import { type Agent, askedIn, type Model, needsAnswer, type Task, titleOf } from '../model.ts'
import { count } from './format.ts'
import { type Show, spaced, STATUS } from './parts.ts'
import type { Place } from './places.ts'
import { type Label, type Picture, Scene, type Target, type Worker } from './scene.ts'
import type { Spot } from './solid.ts'
import { doingOf, type Kind, kindOf, stackOf, statusOf } from './stack.ts'
import { headline, plain } from './words.ts'

// With more agents than this at rest, only the ones at work are drawn.
const RESTING = 8
// As many tasks as anyone would step through with a keyboard. The board has them all.
const LISTED = 100

export const KINDS = [
  { kind: 'asks', name: 'need an answer' },
  { kind: 'claimed', name: 'in progress' },
  { kind: 'open', name: 'open' },
  { kind: 'done', name: 'done' },
] as const satisfies Array<{ kind: Kind; name: string }>
// The longest is shorter on a phone, where all four share its width.
export const nameOf = ({ kind, name }: (typeof KINDS)[number]): string =>
  kind === 'asks' && onPhone() ? 'needs answer' : name

// Each agent on the task it holds, or resting by the last one it did anything about.
export function workersOf(agents: Agent[], model: Model, now: number): Worker[] {
  const workers = agents.flatMap(({ name, latest, task }): Worker[] => {
    const seq = task?.seq ?? latest.ref
    // A cancelled task isn't drawn, so there's nothing to rest by.
    if (seq === null || (model.task(seq)?.status ?? 'cancelled') === 'cancelled') return []
    return [{ name, colour: model.orderOf(name), task: seq, doing: doingOf({ latest, task }, now) }]
  })
  const busy = workers.filter(({ doing }) => doing !== 'idle')
  return workers.length - busy.length > RESTING ? busy : workers
}

const isOf = (kind: Kind) => (task: Task) => kindOf(statusOf(task)) === kind

const personIn = (task: Task): string => {
  const who = plain(askedIn(task).question?.who ?? 'Someone')
  return who.charAt(0).toUpperCase() + who.slice(1)
}

const statusIn = (task: Task): string =>
  needsAnswer(task) ? `Needs an answer from ${personIn(task)}` : STATUS[task.status]

type Options = {
  // The tasks in view, or null for all of them.
  shown: ReadonlySet<number> | null
  pick: (scope: string) => void
  close: () => void
  // Whether scrolling over it comes closer. On a page that scrolls, that would trap the scroll.
  wheel: boolean
}

// Nothing narrowed, and nothing to press but the tasks.
const PLAIN: Options = {
  shown: null,
  pick: () => undefined,
  close: () => undefined,
  wheel: false,
}

type Shown = Pick<Show, 'model' | 'now' | 'current' | 'open'>

export class Overview {
  private scene: Scene | null = null
  private canvas: HTMLCanvasElement | null = null
  private drawing: Picture = { stacks: [], workers: [], current: null, shown: null }
  private tasks = new Map<number, Task>()
  private options = PLAIN
  private open: (task: number) => void = () => undefined
  // Where each finger or the mouse is while it's down, and what they've done since.
  private readonly held = new Map<number, Spot>()
  private far = 0
  private gap = 0
  private push = 0
  // The kind of task it shows by itself, or null for all of them.
  private only: Kind | null = null
  private readonly draw: () => void
  private readonly watching = new ResizeObserver(() => this.fit())

  constructor(draw: () => void = () => undefined) {
    this.draw = draw
    const recolour = () => this.scene?.recolour()
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', recolour)
    new MutationObserver(recolour).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    // Nothing is drawn while the page is hidden.
    document.addEventListener('visibilitychange', () => this.scene?.look())
  }

  template(tasks: Task[], show: Shown, options: Options): TemplateResult {
    const { shown } = options
    const seen = tasks.filter(({ seq }) => shown?.has(seq) ?? true)
    // Once there are none left, it goes back to all of them.
    if (this.only && !seen.some(isOf(this.only))) this.only = null
    const { only } = this
    const listed = [
      // Whoever has to answer hears of it from anywhere, unless they've picked what to see.
      ...(only ? seen : tasks).filter(needsAnswer),
      ...seen.filter((task) => isUnfinished(task) && !needsAnswer(task)),
      ...seen.filter((task) => task.status === 'done').toReversed(),
    ]
      .filter(only ? isOf(only) : () => true)
      .slice(0, LISTED)
    return html`<section
      class=${options.wheel ? 'overview is-page' : 'overview'}
      aria-label="Overview"
    >
      ${this.picture(tasks, show, options)}
      <ul class="ov-list" aria-label="Tasks">
        ${repeat(
          listed,
          (task) => task.seq,
          (task) =>
            html`<li>
              <button
                type="button"
                class="visually-hidden"
                data-task=${task.seq}
                aria-current=${show.current === task.seq ? 'true' : nothing}
                @focus=${(event: FocusEvent) => this.focused(event, task.seq)}
                @blur=${() => this.name(null)}
                @click=${() => this.open(task.seq)}
              >
                ${headline(titleOf(task.body))}.${spaced(statusIn(task))}.
              </button>
            </li>`,
        )}
      </ul>
      <div class="ov-bar">
        <div class="ov-counts" role="group" aria-label="Show only">
          ${KINDS.map((one) => {
            const { kind } = one
            const all = seen.filter(isOf(kind)).length
            return html`<button
              type="button"
              data-kind=${kind}
              aria-pressed=${String(kind === only)}
              ?disabled=${all === 0}
              @click=${() => this.show(kind === only ? null : kind)}
            >
              <i></i><b>${count(all)}</b><span>${spaced(nameOf(one))}</span>
            </button>`
          })}
        </div>
        <div class="ov-turn">
          <button type="button" aria-label="Turn left" @click=${() => this.scene?.turn(1)}>
            ${TURN}
          </button>
          <button type="button" aria-label="Turn right" @click=${() => this.scene?.turn(-1)}>
            ${TURN}
          </button>
        </div>
      </div>
    </section>`
  }

  private show(only: Kind | null): void {
    this.only = only
    this.draw()
  }

  // Starts again with all of them.
  reset(): void {
    this.only = null
  }

  // The drawing by itself, with the names on it. With `places` it's set out by hand, without the lines
  // between tasks.
  picture(
    tasks: Task[],
    show: Shown,
    options: Options = PLAIN,
    places?: ReadonlyMap<number, Place>,
  ): TemplateResult {
    const { model } = show
    this.options = options
    this.open = show.open
    this.tasks = new Map(tasks.map((task) => [task.seq, task]))
    this.drawing = {
      stacks: tasks.map((task) => ({
        ...stackOf(task, model),
        ...(places && { needs: [] }),
      })),
      workers: workersOf(model.agents(), model, show.now),
      current: show.current,
      shown: options.shown,
      only: this.only,
      ...(places && { places }),
    }
    return html`<canvas
        aria-hidden="true"
        @pointerdown=${this.press}
        @pointermove=${this.move}
        @pointerup=${this.release}
        @pointercancel=${this.release}
        @pointerleave=${() => this.name(null)}
        @wheel=${{ handleEvent: this.scroll, passive: false }}
      ></canvas>
      <div class="ov-people" aria-hidden="true">
        ${repeat(
          tasks.filter(needsAnswer),
          (task) => task.seq,
          (task) =>
            html`<button
              type="button"
              tabindex="-1"
              data-person=${task.seq}
              @click=${() => this.open(task.seq)}
            >
              ${personIn(task)}
            </button>`,
        )}
      </div>
      <p class="ov-tip" aria-hidden="true" hidden></p>`
  }

  // After each draw, once the canvas is in the page.
  settle(root: HTMLElement): void {
    const canvas = root.querySelector<HTMLCanvasElement>('.overview > canvas')
    if (canvas !== this.canvas) {
      this.scene?.stop()
      this.watching.disconnect()
      this.canvas = canvas
      this.scene = canvas && new Scene(canvas, (labels) => this.place(labels))
      if (canvas) this.watching.observe(canvas)
    }
    if (!this.scene) return
    this.fit()
    this.scene.show(this.drawing)
  }

  // Keeps the picture clear of the counts under it, and of a thread that lies over it.
  private fit(): void {
    const { canvas } = this
    const parent = canvas?.parentElement
    if (!parent) return
    const { width, height, right } = canvas.getBoundingClientRect()
    const thread = canvas.closest('.reader')?.querySelector('.thread')?.getBoundingClientRect()
    const over = thread ? Math.max(0, right - thread.left) : 0
    const edge = width > 640 ? 36 : 12
    const bar = parent.querySelector('.ov-bar')?.clientHeight ?? 0
    // A thread over all of it leaves nothing to keep clear.
    const free = over < width * 0.7 ? over : 0
    // Where it runs on past what stands on it, the page pads it.
    const { paddingTop, paddingRight, paddingBottom, paddingLeft } = getComputedStyle(parent)
    this.scene?.resize(width, height, {
      top: 24 + parseFloat(paddingTop),
      right: edge + free + parseFloat(paddingRight),
      bottom: bar + 8 + parseFloat(paddingBottom),
      left: edge + parseFloat(paddingLeft),
    })
  }

  // Puts each person's name over the task that waits for them.
  private place(labels: Label[]): void {
    const parent = this.canvas?.parentElement
    if (!parent) return
    const spots = new Map(labels.map((label) => [String(label.seq), label]))
    for (const person of $$('.ov-people button', parent)) {
      const spot = spots.get(person.dataset.person ?? '')
      person.hidden = !spot
      if (!spot) continue
      person.style.opacity = String(spot.shown)
      person.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -100%)`
    }
  }

  // Shows what's being pointed at, by name.
  private name(target: Target | null, spot?: Spot): void {
    this.scene?.point(target)
    const tip = this.canvas?.parentElement?.querySelector<HTMLElement>('.ov-tip')
    const task = this.tasks.get(target?.seq ?? -1)
    if (!tip || !this.canvas) return
    tip.hidden = !task || !spot
    if (!task || !spot) return
    tip.textContent = headline(titleOf(task.body))
    const most = this.canvas.clientWidth - tip.offsetWidth - 10
    const left = Math.max(10, Math.min(most, spot[0] - tip.offsetWidth / 2))
    tip.style.transform = `translate(${left}px, ${Math.max(10, spot[1] - tip.offsetHeight - 18)}px)`
  }

  private focused({ target }: FocusEvent, seq: number): void {
    // A press moves focus here too, as when a thread closes, and then there's nothing to point out.
    if (!(target instanceof Element) || !target.matches(':focus-visible')) return
    this.name({ seq }, this.scene?.topOf(seq) ?? undefined)
  }

  /* ---------- a drag turns it, a pinch or a scroll comes closer, a press opens a task ---------- */

  private readonly press = (event: PointerEvent): void => {
    this.canvas?.setPointerCapture(event.pointerId)
    this.held.set(event.pointerId, [event.offsetX, event.offsetY])
    this.far = this.gap = this.push = 0
  }

  private readonly move = (event: PointerEvent): void => {
    const { canvas, scene } = this
    if (!canvas || !scene) return
    const spot: Spot = [event.offsetX, event.offsetY]
    const was = this.held.get(event.pointerId)
    if (!was) {
      const target = scene.find(spot)
      canvas.dataset.over = target ? 'true' : 'false'
      if (event.pointerType === 'mouse') this.name(target, spot)
      return
    }
    const across = spot[0] - was[0]
    this.held.set(event.pointerId, spot)
    this.far += Math.abs(across) + Math.abs(spot[1] - was[1])
    if (this.far < 6) return
    this.name(null)
    const [first, second] = this.held.values()
    if (first && second) {
      const gap = Math.hypot(first[0] - second[0], first[1] - second[1])
      const middle: Spot = [(first[0] + second[0]) / 2, (first[1] + second[1]) / 2]
      if (this.gap > 0) scene.zoom(gap / this.gap, middle)
      this.gap = gap
    } else {
      scene.spin(-across * 0.0052)
      this.push = this.push * 0.6 - across * 0.03
    }
  }

  private readonly release = (event: PointerEvent): void => {
    const { scene } = this
    if (!this.held.delete(event.pointerId) || !scene) return
    if (this.far >= 6) {
      scene.settle(Math.max(-0.8, Math.min(0.8, this.push)))
      return
    }
    if (event.type === 'pointercancel') return
    const target = scene.find([event.offsetX, event.offsetY])
    if (target?.seq !== undefined) this.open(target.seq)
    else if (this.drawing.current !== null) this.options.close()
    else if (!target && this.only) this.show(null)
    // A file's ground leads to it, and anywhere else leads back out.
    else this.options.pick(target?.path ?? '')
    scene.recentre()
  }

  private readonly scroll = (event: WheelEvent): void => {
    // A pinch on a trackpad arrives as a scroll with this key.
    if (!this.options.wheel && !event.ctrlKey) return
    event.preventDefault()
    const much = event.ctrlKey ? 0.012 : 0.0022
    this.scene?.zoom(Math.exp(-event.deltaY * much), [event.offsetX, event.offsetY])
  }
}

const TURN = html`<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
  <path
    d="M3 8.5a5 5 0 1 0 1.6-3.7L2.5 6.7M2.5 3v3.7h3.7"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>`
