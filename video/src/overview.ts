// The site's own overview, run on the film's clock. Its blocks fall and its agents jump as they do in
// the reader. The film says when things happen and where the camera is.
import {
  type Colours,
  type Label,
  type Picture,
  Scene,
  type Worker,
} from '../../apps/site/src/reader/scene.ts'
import { css, type Point, REST, type Spot, square } from '../../apps/site/src/reader/solid.ts'
import { workersOf } from '../../apps/site/src/reader/overview.ts'
import { stackOf } from '../../apps/site/src/reader/stack.ts'
import { Model } from '../../apps/site/src/model.ts'
import type { Job } from './job.ts'
import { FPS, H, W } from './theme.ts'

// The gap between two places, in the overview's units.
export const PITCH = 4.6
export const spotOf = ([column, row]: readonly [number, number]): Spot => [
  column * PITCH,
  row * PITCH,
]

// A file's ground under four tasks, as wide as the overview draws it.
const PLATE = 2 * PITCH + 0.84

// Where the camera is: what it looks at, how large that is, where it's put in the frame, and how far
// round it has turned.
export type View = { look: Spot; scale: number; on: Spot; turn: number }

class FilmScene extends Scene {
  plate: Spot | null = null
  private turned = 0

  // It draws when the film asks for a frame, and never by itself.
  override look(): void {}
  protected override steer(): boolean {
    return false
  }

  see({ look: [x, y], scale, on, turn }: View): void {
    const { camera } = this
    this.turned = turn
    camera.yaw = REST + turn * 2 * Math.PI
    camera.scale = scale
    const [left, top] = camera.flat([x, y, 0])
    camera.x = on[0] - left * scale
    camera.y = on[1] - top * scale
  }

  advance(): void {
    this.step(1 / FPS)
  }

  // The lines between tasks show what an answer holds up. There are too many to take in otherwise.
  paint(): void {
    const all = this.links
    this.links = new Map([...all].filter(([, { asks }]) => asks))
    this.draw()
    this.links = all
  }

  // One file has no ground in the reader, since there's nothing to tell it from. Here it does from
  // the start, because it's what the logo opened into.
  protected override drawGrid(pen: CanvasRenderingContext2D, colours: Colours): void {
    // Lines this fine turn to mush in a small video when they all move at once, so they go as it
    // starts to turn, and come back when it stops.
    pen.save()
    pen.globalAlpha = Math.max(0, 1 - 12 * Math.sin(Math.PI * this.turned))
    super.drawGrid(pen, colours)
    pen.restore()
    if (!this.plate) return
    const [x, y] = this.plate
    for (const [z, face] of [
      [-0.42, colours.fileSide],
      [0, colours.file],
    ] as const) {
      pen.beginPath()
      for (const spot of square(this.camera, [x, y, z], PLATE)) pen.lineTo(...spot)
      pen.fillStyle = css(face)
      pen.fill()
    }
  }

  // Has an agent arrive from somewhere else than where it stands.
  from(name: string, spot: Spot, arc: number): void {
    for (const actor of this.actors.values()) {
      if (actor.worker.name === name) {
        Object.assign(actor, { from: this.ground(spot), part: 0, arc, here: { is: 1, to: 1 } })
      }
    }
  }

  // What's on the ground at a spot in the frame.
  private ground([left, top]: Spot): Point {
    const { camera } = this
    const across = (left - camera.x) / camera.scale / Math.sqrt(1.5)
    const down = (top - camera.y) / camera.scale / Math.SQRT1_2
    const [cos, sin] = [Math.cos(camera.yaw), Math.sin(camera.yaw)]
    return [across * cos + down * sin, down * cos - across * sin, 0]
  }
}

export type Script = {
  // The first file's ground, and when the film has to draw it.
  plate: { at: Spot; from: number; until: number }
  // When each entry is seen, by its number.
  when: (seq: number) => number
  view: (t: number) => View
  // The tasks in view, if not all of them, and the one that's open.
  shown: (t: number) => number[] | null
  current: (t: number) => number | null
  // Agents the log says nothing about yet: where they are, until when.
  extras: Array<{ from: number; until: number; worker: Worker }>
  // Who flies in from outside the picture, and from where in the frame.
  flights: Map<string, { at: number; spot: Spot; arc: number }>
}

// Plays the job up to any frame. Going back means playing it again from the start, which takes a few
// milliseconds, since nothing is drawn on the way.
export class Player {
  labels: Label[] = []
  private readonly canvas: HTMLCanvasElement
  private readonly job: Job
  private readonly script: Script
  private scene: FilmScene
  private model = new Model([])
  private frame = -1
  private seen = 0
  private told = ''

  constructor(canvas: HTMLCanvasElement, job: Job, script: Script) {
    this.canvas = canvas
    this.job = job
    this.script = script
    this.scene = this.begin()
  }

  private begin(): FilmScene {
    this.scene?.stop()
    const scene = new FilmScene(this.canvas, (labels) => {
      this.labels = labels
    })
    scene.resize(W, H, { top: 0, right: 0, bottom: 0, left: 0 })
    this.model = new Model([])
    this.frame = -1
    this.seen = 0
    this.told = ''
    return scene
  }

  draw(frame: number): void {
    if (frame < this.frame) this.scene = this.begin()
    const { scene, script } = this
    const { at, from, until } = script.plate
    while (this.frame < frame) {
      this.frame += 1
      const t = this.frame / FPS
      scene.see(script.view(t))
      this.hear(t)
      scene.advance()
    }
    const now = frame / FPS
    scene.plate = from <= now && now < until ? at : null
    scene.paint()
  }

  // Shows whatever has happened by now.
  private hear(t: number): void {
    const { job, model, scene, script } = this
    while (this.seen < job.log.length && script.when(this.seen + 1) <= t) {
      const entry = job.log[this.seen++]
      if (entry) model.add(entry)
    }
    const extras = script.extras.filter(({ from, until }) => from <= t && t < until)
    const [shown, current] = [script.shown(t), script.current(t)]
    const key = [
      this.seen,
      shown,
      current,
      ...extras.map(({ worker }) => `${worker.name}${worker.task}`),
    ].join(' ')
    if (key === this.told || this.seen === 0) return
    this.told = key
    const workers = workersOf(model.agents(), model, model.now)
    const known = new Set(workers.map(({ name }) => name))
    const picture: Picture = {
      stacks: model.tasks().map((task) => stackOf(task, model)),
      workers: [
        ...workers,
        ...extras.map(({ worker }) => worker).filter(({ name }) => !known.has(name)),
      ],
      current,
      shown: shown && new Set(shown),
      places: job.places,
    }
    if (picture.stacks.length === 0) return
    scene.show(picture)
    for (const [name, { at, spot, arc }] of script.flights) {
      if (at <= t && t < at + 1 / FPS) scene.from(name, spot, arc)
    }
  }
}
