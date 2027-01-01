// The overview's picture, on a canvas. A task is a stack of blocks standing on its file's ground, and
// each block is a step: an outline until it's done, then solid. A line joins a task to each one it
// needs. Agents are the cubes with eyes, and whatever waits for a person is amber.
import { motionOK } from '../dom.ts'
import { folderOf } from '../model.ts'
import { type Place, Places } from './places.ts'
import {
  type Box,
  Camera,
  type Colour,
  contains,
  css,
  facesOf,
  mix,
  type Point,
  QUARTER,
  REST,
  type Spot,
  square,
  touches,
  trace,
  union,
} from './solid.ts'
import { blocksOf, type Kind, kindOf, type Stack } from './stack.ts'

export type Worker = {
  name: string
  // Which of the agents' colours it has.
  colour: number
  task: number
  doing: 'working' | 'quiet' | 'idle'
}
export type Picture = {
  stacks: Stack[]
  workers: Worker[]
  // The task whose thread is open.
  current: number | null
  // The tasks in view, or null for all of them. The rest fade, and the camera leaves them.
  shown: ReadonlySet<number> | null
  // The only kind of task there is, and null or nothing for all of them. They stand closer together, and
  // the rest go.
  only?: Kind | null
  // Where each task stands, for a picture set out by hand. It keeps still while the work goes on.
  places?: ReadonlyMap<number, Place>
}
// Something that can be pointed at: a task, or a file.
export type Target = { seq: number; path?: undefined } | { path: string; seq?: undefined }
// Where the name of whoever a task waits for goes.
export type Label = { seq: number; x: number; y: number; shown: number }

// Sizes, in the units of the site's drawings.
const PITCH = 4.6
const PLATE = 3.6
const BASE = 0.16
const BLOCK = 2.4
const TALL = 0.86
const FLAT = 0.4
const SEAM = 0.07
const CUBE = 1.12
// How far down a file's ground goes.
const DEPTH = 0.42
const EDGE = PITCH / 2 + 0.42
// How wide the lines between tasks are.
const LINE = 0.17

// With fewer pixels than this to a unit there's no room for detail, then none for single blocks.
const DETAIL = 14
const BLOCKS = 6.5
// The closest it comes by itself, and with one kind of task, which is a part of a bigger picture.
const CLOSE = 50
const PART = 26

const TOKENS = {
  ground: '--ground',
  text: '--on-ground',
  file: '--file',
  fileSide: '--file-side',
  plate: '--plate',
  plateSide: '--plate-side',
  block: '--block',
  blockSide: '--block-side',
  ask: '--ask',
  askSide: '--ask-side',
  held: '--held',
  heldSide: '--held-side',
  cast: '--ground-cast',
} as const
const INK: Colour = [11, 18, 34]
const WHITE: Colour = [255, 255, 255]
export type Colours = Record<keyof typeof TOKENS, Colour> & { agents: Colour[] }

// A number on its way to another.
type Eased = { is: number; to: number }
const still = (is: number): Eased => ({ is, to: is })
function ease(value: Eased, share: number): boolean {
  const left = value.to - value.is
  if (Math.abs(left) < 0.002) {
    value.is = value.to
    return left !== 0
  }
  value.is += left * share
  return true
}

type Named = { path: string; dim: number; name: ReturnType<Scene['nameOf']> }
type Block = { person: boolean; built: Eased; ask: Eased; above: number; speed: number }
type Standing = {
  stack: Stack
  // Where it is, and where it's going.
  x: number
  y: number
  at: Spot
  blocks: Block[]
  here: Eased
  // Whether it can't start until someone answers.
  held: Eased
  beam: Eased
  dim: Eased
  // How high the beam goes, and how much higher to clear another one's name.
  high: number
  lift: Eased
  hop: number
  speed: number
  wait: number
  // Where it was last painted.
  box: Box
}
type Actor = {
  worker: Worker
  from: Point
  to: Point
  // How far through its jump it is, and how high that goes.
  part: number
  arc: number
  here: Eased
  seed: number
  box: Box
}
type Link = { from: Standing; to: Standing; path: Place[]; open: Eased; asks: boolean; box: Box }

const heightOf = ({ built }: Block) => FLAT + (TALL - FLAT) * built.is
const NOWHERE: Box = [0, 0, 0, 0]
const topOf = ({ blocks }: Standing) => blocks.reduce((z, block) => z + heightOf(block), BASE)

// The way from a task to one that needs it, along the lines between the plates.
export function route([x, y]: Place, [toX, toY]: Place): Place[] {
  const [across, down] = [toX - x, toY - y]
  if (Math.abs(across) + Math.abs(down) === 1)
    return [
      [x, y],
      [toX, toY],
    ]
  const column = x + (across < 0 ? -0.5 : 0.5)
  const row = toY - (down < 0 ? -0.5 : 0.5)
  return [
    [x, y],
    [column, y],
    [column, row],
    [toX, row],
    [toX, toY],
  ]
}

// The film in video/ runs one on its own clock, so what that needs is protected, not private.
export class Scene {
  private readonly canvas: HTMLCanvasElement
  private readonly pen: CanvasRenderingContext2D | null
  private readonly drawn: (labels: Label[]) => void
  protected readonly camera = new Camera()
  private readonly standing = new Map<number, Standing>()
  protected readonly actors = new Map<string, Actor>()
  protected links = new Map<string, Link>()
  private places = new Places(1.5)
  private readonly widths = new Map<string, readonly [folder: number, name: number]>()
  // What was painted last: the tasks from the furthest to the nearest, and the files' names.
  private order: Standing[] = []
  private files: Named[] = []
  // The names from before everything went somewhere else. They go first, and then the new ones come.
  private old: Named[] = []
  private named = still(1)
  // What has moved or changed since: all of it, or only these.
  protected whole = true
  private readonly changed = new Set<Standing | Actor>()
  private picture: Picture = { stacks: [], workers: [], current: null, shown: null }
  private colours: Colours | null = null
  private over: Target | null = null

  private width = 0
  private height = 0
  private pad = { top: 0, right: 0, bottom: 0, left: 0 }
  private zoomed = 1
  private moved: Spot = [0, 0]
  private turning: number | null = null
  private aim: { scale: number; x: number; y: number } | null = null
  // Whether the camera goes straight to where it should be.
  private jump = true

  private clock = 0
  private last = 0
  private frame: number | null = null
  private calm = false
  // Whether any of it is on screen. There's nothing to draw for otherwise.
  private seen = true
  private readonly watching = new IntersectionObserver((changes) => {
    this.seen = changes.at(-1)?.isIntersecting ?? true
    if (this.seen) this.look()
  })

  constructor(canvas: HTMLCanvasElement, drawn: (labels: Label[]) => void) {
    this.canvas = canvas
    this.pen = canvas.getContext('2d')
    this.drawn = drawn
    this.watching.observe(canvas)
    // Names are painted, so they have to be painted again once their font is here.
    void document.fonts.ready.then(() => {
      this.widths.clear()
      this.look()
    })
  }

  stop(): void {
    this.watching.disconnect()
    if (this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
  }

  /* ---------- what to show ---------- */

  show(picture: Picture): void {
    const first = this.standing.size === 0
    const before = this.picture
    this.picture = picture
    this.calm = !motionOK()
    const seqs = new Set(picture.stacks.map(({ seq }) => seq))
    for (const seq of this.standing.keys()) if (!seqs.has(seq)) this.standing.delete(seq)
    this.whole ||= before.current !== picture.current || before.shown !== picture.shown
    const { only = null } = picture
    const turned = only !== (before.only ?? null)
    if (turned) {
      this.places = new Places(this.shape)
      this.old = this.names()
      this.named = { is: 0, to: 1 }
    }
    this.place()
    const step = Math.min(0.045, 1.8 / Math.max(1, picture.stacks.length))
    for (const [i, stack] of picture.stacks.entries()) {
      const standing = this.standing.get(stack.seq) ?? this.found(stack)
      const was = standing.stack
      standing.stack = stack
      this.stand(standing, this.calm)
      this.build(standing)
      if (was.status !== stack.status || was.done !== stack.done) {
        this.changed.add(standing)
        // The lines from whatever waits for an answer change with it, wherever they lead.
        this.whole ||= was.status === 'asks' || stack.status === 'asks'
      }
      if (first && !this.calm) standing.wait = i * step
    }
    this.join(first)
    this.hold()
    this.cast(first)
    this.fade()
    const done = ({ stacks }: Picture) =>
      stacks.length > 1 && stacks.every(({ status }) => status === 'done' || status === 'cancelled')
    if (!first && done(picture) && !done(before)) this.cheer()
    if (first) this.jump = true
    // Someone who has moved the picture keeps it where they put it, unless they've gone elsewhere.
    if (turned || before.shown !== picture.shown) this.recentre()
    this.aim = null
    this.wake()
  }

  // Gives each task that's new to the picture a place in it.
  private place(): void {
    const { only, stacks } = this.picture
    for (const { seq, path, status } of stacks) {
      if (this.places.of.has(seq) || (only && kindOf(status) !== only)) continue
      this.places.add(seq, path)
    }
  }

  private found(stack: Stack): Standing {
    const now = this.calm ? 1 : 0
    const standing: Standing = {
      stack,
      x: 0,
      y: 0,
      at: [0, 0],
      blocks: stack.blocks.map((person) => ({
        person,
        built: still(0),
        ask: still(0),
        above: 0,
        speed: 0,
      })),
      here: still(now),
      held: still(0),
      beam: still(0),
      dim: still(0),
      high: 0,
      lift: still(0),
      hop: 0,
      speed: 0,
      wait: 0,
      box: NOWHERE,
    }
    this.whole = true
    this.standing.set(stack.seq, standing)
    return standing
  }

  // One without a place is on its way out, and goes from where it is.
  private stand(standing: Standing, now: boolean): void {
    const { seq } = standing.stack
    const place = this.picture.places?.get(seq) ?? this.places.of.get(seq)
    if (!place) return
    standing.at = [place[0] * PITCH, place[1] * PITCH]
    if (now || standing.here.is < 0.01) [standing.x, standing.y] = standing.at
  }

  // Sets where each of a task's blocks is going.
  private build(standing: Standing): void {
    const { status } = standing.stack
    const { blocks } = standing
    const wasDone = blocks.length > 0 && blocks.every(({ built }) => built.to === 1)
    const kind = kindOf(status)
    standing.here.to = kind && kind === (this.picture.only ?? kind) ? 1 : 0
    const kinds = blocksOf(standing.stack)
    for (const [i, block] of blocks.entries()) {
      const up = kinds[i] !== 'planned'
      if (up && block.built.to === 0) {
        block.above = 5 + i
        block.speed = 0
      }
      block.built.to = up ? 1 : 0
      block.ask.to = kinds[i] === 'asks' ? 1 : 0
      if (this.calm) Object.assign(block, { above: 0, speed: 0 })
    }
    standing.beam.to = status === 'asks' ? standing.here.to : 0
    if (status === 'done' && !wasDone && !this.calm) standing.speed = 3.4
  }

  // Joins each task to the ones it needs.
  private join(first: boolean): void {
    const links = new Map<string, Link>()
    for (const to of this.standing.values()) {
      if (to.stack.status === 'cancelled') continue
      for (const seq of to.stack.needs) {
        const from = this.standing.get(seq)
        if (!from || from.stack.status === 'cancelled') continue
        const name = `${seq} ${to.stack.seq}`
        const open = from.stack.status === 'done' ? 1 : 0
        const link = this.links.get(name) ?? {
          from,
          to,
          path: [],
          open: still(first ? 0 : open),
          asks: false,
          box: NOWHERE,
        }
        link.open.to = open
        links.set(name, link)
      }
    }
    this.links = links
  }

  // Everything still to do that would have to wait for these tasks, however far on.
  private after(seqs: Iterable<number>): Set<number> {
    const found = new Set(seqs)
    const start = found.size
    // A set hands over what's added to it on the way, so this follows every link to its end.
    for (const seq of found) {
      for (const { from, to, open } of this.links.values()) {
        if (from.stack.seq === seq && open.to === 0) found.add(to.stack.seq)
      }
    }
    return new Set([...found].slice(start))
  }

  // What nobody can start until someone answers, and how tall that makes the light over it.
  private hold(): void {
    const asks = [...this.standing.values()].filter(({ stack }) => stack.status === 'asks')
    const counts = asks.map(({ stack }) => this.after([stack.seq]).size)
    const most = Math.max(1, ...counts)
    const held = this.after(asks.map(({ stack }) => stack.seq))
    for (const [i, standing] of asks.entries()) {
      standing.high = 2 + 3.2 * Math.sqrt((counts[i] ?? 0) / most)
      held.add(standing.stack.seq)
    }
    for (const standing of this.standing.values()) {
      standing.held.to = held.has(standing.stack.seq) ? 1 : 0
    }
    for (const link of this.links.values()) {
      link.asks = link.open.to === 0 && held.has(link.from.stack.seq)
    }
  }

  // Puts each agent on what it's working on, or beside the last thing it did.
  private cast(first: boolean): void {
    const seen = new Set<string>()
    for (const worker of this.picture.workers) {
      const standing = this.standing.get(worker.task)
      if (!standing?.here.to) continue
      const name = `${worker.name} ${worker.doing === 'idle' ? '' : worker.task}`.trim()
      seen.add(name)
      const to = this.seat(worker, standing)
      const known =
        this.actors.get(name) ??
        // One that has just taken a task comes from wherever it was.
        [...this.actors].find(
          ([key, { worker: was }]) => was.name === worker.name && !seen.has(key),
        )?.[1]
      if (!known) {
        this.actors.set(name, {
          worker,
          from: to,
          to,
          part: 1,
          arc: 0,
          here: { is: this.calm ? 1 : 0, to: 1 },
          seed: (this.actors.size * 1.7) % 6,
          box: NOWHERE,
        })
        continue
      }
      for (const [key, actor] of this.actors) if (actor === known) this.actors.delete(key)
      this.actors.set(name, known)
      const [x, y] = known.to
      const far = Math.hypot(to[0] - x, to[1] - y)
      if (!first && far + Math.abs(to[2] - known.to[2]) > 0.05) {
        known.from = this.positionOf(known)
        known.part = 0
        known.arc = far > 1.5 ? 2.6 + far * 0.16 : 1.4
      }
      Object.assign(known, { worker, to })
      known.here.to = 1
    }
    for (const [name, actor] of this.actors) if (!seen.has(name)) actor.here.to = 0
  }

  private seat({ doing }: Worker, { stack, x, y, blocks }: Standing): Point {
    if (doing === 'idle' && stack.status !== 'done') return [x + 1.3, y + 1.3, BASE]
    const up = stack.status === 'done' ? blocks.length : Math.min(stack.done, blocks.length)
    return [x, y, BASE + up * TALL]
  }

  private positionOf({ from, to, part, arc }: Actor): Point {
    const t = part < 0.5 ? 2 * part * part : 1 - (2 - 2 * part) ** 2 / 2
    const along = (axis: 0 | 1 | 2) => from[axis] + (to[axis] - from[axis]) * t
    return [along(0), along(1), along(2) + Math.sin(Math.PI * part) * arc]
  }

  // Leaves what's in view, or a picked task with what it needs and what needs it.
  private fade(): void {
    const { current, shown } = this.picture
    const near = current === null ? null : this.after([current]).add(current)
    if (near) {
      for (const { from, to, open } of this.links.values()) {
        if (to.stack.seq === current && open.to === 0) near.add(from.stack.seq)
      }
    }
    for (const { stack, dim } of this.standing.values()) {
      dim.to = (near ? near.has(stack.seq) : (shown?.has(stack.seq) ?? true)) ? 0 : 1
    }
  }

  // Everything's finished, so a wave runs through it all.
  private cheer(): void {
    if (this.calm) return
    for (const standing of this.standing.values()) {
      standing.wait = 0.4 + Math.max(0, this.camera.depth(standing.x, standing.y) + 30) * 0.02
      standing.speed = 6.5
    }
  }

  /* ---------- moving around ---------- */

  resize(width: number, height: number, pad: Scene['pad']): void {
    const same = width === this.width && height === this.height
    if (same && Object.entries(pad).every(([side, n]) => Reflect.get(this.pad, side) === n)) return
    if (!same) {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      this.canvas.width = Math.round(width * ratio)
      this.canvas.height = Math.round(height * ratio)
      this.pen?.setTransform(ratio, 0, 0, ratio, 0, 0)
      const across = (width - pad.left - pad.right) / (height - pad.top - pad.bottom)
      const shape = across > 1.6 ? 1.5 : across > 1 ? 0.95 : 0.55
      this.arrange(shape)
      this.jump = true
    }
    Object.assign(this, { width, height, pad })
    this.look()
  }

  private shape = 1.5
  private arrange(shape: number): void {
    if (shape === this.shape) return
    this.shape = shape
    this.places = new Places(shape)
    this.place()
    for (const standing of this.standing.values()) this.stand(standing, true)
    this.join(false)
    for (const actor of this.actors.values()) {
      const standing = this.standing.get(actor.worker.task)
      if (standing) Object.assign(actor, { to: this.seat(actor.worker, standing), part: 1 })
    }
  }

  // Turns it by quarters, which bring it to rest seen from another corner.
  turn(quarters: number): void {
    this.turning = (this.turning ?? this.camera.yaw) + quarters * QUARTER
    this.look()
  }

  spin(by: number): void {
    this.turning = null
    this.camera.yaw += by
    this.look()
  }

  // Comes to rest on the nearest corner to where it was heading.
  settle(push: number): void {
    const { yaw } = this.camera
    this.turning = Math.round((yaw + push - REST) / QUARTER) * QUARTER + REST
    this.look()
  }

  zoom(by: number, [x, y]: Spot): void {
    const zoomed = Math.max(1, Math.min(8, this.zoomed * by))
    const [left, top] = [x - this.middle[0], y - this.middle[1]]
    const share = zoomed / this.zoomed
    this.moved =
      zoomed === 1
        ? [0, 0]
        : [(this.moved[0] - left) * share + left, (this.moved[1] - top) * share + top]
    this.zoomed = zoomed
    this.look()
  }

  recentre(): void {
    this.zoomed = 1
    this.moved = [0, 0]
    this.look()
  }

  // What's at a spot on the canvas.
  find(spot: Spot): Target | null {
    const { camera, order, files } = this
    const task = order.findLast((standing) =>
      [
        ...facesOf(camera, [standing.x, standing.y, 0], PLATE, BASE),
        ...facesOf(camera, [standing.x, standing.y, BASE], BLOCK, topOf(standing) - BASE),
      ].some(({ corners }) => contains(corners, spot)),
    )
    if (task) return { seq: task.stack.seq }
    const named = files.findLast(({ name }) =>
      contains(
        name.corners.map((corner) => camera.at(corner)),
        spot,
      ),
    )
    const on = ({ x, y }: Standing) => contains(square(camera, [x, y, 0], EDGE * 2), spot)
    const path = named?.path ?? (files.length > 1 ? order.findLast(on)?.stack.path : undefined)
    return path === undefined ? null : { path }
  }

  point(target: Target | null): void {
    if (target?.seq === this.over?.seq && target?.path === this.over?.path) return
    for (const one of [this.over, target]) {
      const standing = this.standing.get(one?.seq ?? 0)
      if (standing) this.changed.add(standing)
      this.whole ||= one?.path !== undefined
    }
    this.over = target
    this.wake()
  }

  topOf(seq: number): Spot | null {
    const standing = this.standing.get(seq)
    return standing ? this.camera.at([standing.x, standing.y, topOf(standing)]) : null
  }

  recolour(): void {
    this.colours = null
    this.look()
  }

  /* ---------- frames, only while something moves ---------- */

  // Everything may look different now, or be somewhere else.
  look(): void {
    this.aim = null
    this.whole = true
    this.wake()
  }

  private wake(): void {
    if (this.frame !== null) return
    this.last = performance.now()
    this.frame = requestAnimationFrame((now) => this.next(now))
  }

  private next(now: number): void {
    this.frame = null
    if (!this.canvas.isConnected || this.width === 0) return
    this.calm = !motionOK()
    // Slow frames make it jerkier, not slower: it still gets where it's going at the same time.
    let moving = false
    let left = Math.min(0.5, Math.max(0.001, (now - this.last) / 1000))
    for (; left > 0; left -= 0.05) moving = this.step(Math.min(0.05, left))
    // An agent at work never quite stops, but it doesn't need every frame.
    const alive =
      !this.calm &&
      ([...this.actors.values()].some(({ worker }) => worker.doing === 'working') ||
        [...this.standing.values()].some(({ beam }) => beam.is > 0))
    this.last = now
    this.draw()
    if (document.hidden || !this.seen || !(moving || alive)) return
    const again = () => {
      this.frame = requestAnimationFrame((next) => this.next(next))
    }
    if (moving) again()
    else {
      this.frame = requestAnimationFrame(() => {
        this.frame = null
        again()
      })
    }
  }

  private boxOf(thing: Standing | Actor): Box {
    if ('worker' in thing) {
      const [x, y, z] = this.positionOf(thing)
      // What arrives while it works comes from further off than it's wide.
      return this.camera.around([x, y], 3.4, 0, z + 2.6)
    }
    const falling = Math.max(0, ...thing.blocks.map(({ above }) => above))
    const top = this.beamTop(thing) + falling + 0.5
    return this.camera.around([thing.x, thing.y], EDGE * Math.SQRT2, -DEPTH, top)
  }

  protected step(time: number): boolean {
    this.clock += time
    const share = (speed: number) => (this.calm ? 1 : 1 - Math.exp(-time * speed))
    let moving = this.steer(share)
    if (ease(this.named, share(5))) moving = this.whole = true
    moving = this.partNames(share(7)) || moving
    for (const standing of this.standing.values()) {
      if (standing.wait > 0 && !this.calm) {
        standing.wait -= time
        moving = true
        continue
      }
      const settling = this.settleDown(standing, time, share)
      moving ||= settling
      // The next step of a task in hand glows, and so does whatever waits for an answer.
      if (settling || standing.beam.is > 0 || standing.stack.status === 'claimed') {
        this.changed.add(standing)
      }
    }
    // The dashes along a picked task's lines run.
    this.whole ||= this.picture.current !== null
    for (const link of this.links.values()) {
      if (ease(link.open, share(2.4))) moving = this.whole = true
    }
    for (const [name, actor] of this.actors) {
      // It goes wherever its task does.
      const on = this.standing.get(actor.worker.task)
      if (on) actor.to = this.seat(actor.worker, on)
      if (actor.part < 1) {
        const length = actor.arc > 2 ? 0.85 : 0.5
        actor.part = this.calm ? 1 : Math.min(1, actor.part + time / length)
        moving = true
      }
      moving = ease(actor.here, share(7)) || moving
      // Even one that rests breathes.
      this.changed.add(actor)
      if (actor.here.to === 0 && actor.here.is < 0.02) this.actors.delete(name)
    }
    return moving
  }

  protected steer(share: (speed: number) => number): boolean {
    const { camera } = this
    let moving = false
    if (this.turning !== null) {
      camera.yaw += (this.turning - camera.yaw) * share(5)
      if (Math.abs(camera.yaw - this.turning) < 0.001) {
        // However far round it's been, the same corner is the same angle.
        camera.yaw = ((this.turning % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
        this.turning = null
      }
      this.aim = null
      this.whole = true
      moving = true
    }
    this.aim ??= this.target()
    const to = this.aim
    const far =
      Math.abs(to.x - camera.x) + Math.abs(to.y - camera.y) + Math.abs(to.scale - camera.scale)
    // The last bit is too short to see, so it isn't worth painting everything again for.
    const much = this.jump || far <= 0.2 ? 1 : share(5.5)
    moving ||= far > 0.2
    if (far > 0) this.whole = true
    camera.x += (to.x - camera.x) * much
    camera.y += (to.y - camera.y) * much
    camera.scale += (to.scale - camera.scale) * much
    this.jump = false
    return moving
  }

  private settleDown(standing: Standing, time: number, share: (speed: number) => number): boolean {
    let moving = false
    if (this.calm) standing.hop = standing.speed = 0
    if (standing.speed !== 0 || standing.hop > 0) {
      // The fall comes before the move, or on a slow frame it would add enough to bounce for ever.
      standing.speed -= 26 * time
      standing.hop += standing.speed * time
      if (standing.hop < 0) {
        standing.hop = 0
        standing.speed = standing.speed < -2.4 ? -standing.speed * 0.32 : 0
      }
      moving = true
    }
    const far = [standing.at[0] - standing.x, standing.at[1] - standing.y] as const
    if (far[0] !== 0 || far[1] !== 0) {
      const part = Math.hypot(...far) < 0.01 ? 1 : share(6)
      standing.x += far[0] * part
      standing.y += far[1] * part
      moving = this.whole = true
    }
    moving = ease(standing.held, share(7)) || moving
    if (ease(standing.here, share(7))) {
      moving = true
      // Its file's ground closes up behind one that leaves.
      this.whole ||= standing.here.to === 0
    }
    // Its file's ground and name fade with it.
    if (ease(standing.dim, share(7))) moving = this.whole = true
    moving = ease(standing.beam, share(4)) || moving
    for (const block of standing.blocks) {
      moving = ease(block.built, share(11)) || moving
      moving = ease(block.ask, share(6)) || moving
      if (block.above > 0) {
        block.speed -= 34 * time
        block.above += block.speed * time
        if (block.above <= 0) {
          block.speed = block.speed < -4 ? -block.speed * 0.18 : 0
          block.above = block.speed > 0 ? 0.001 : 0
        }
        moving = true
      }
    }
    return moving
  }

  // Two people's names never cover each other: the one behind stands taller.
  private partNames(share: number): boolean {
    const { camera } = this
    const asks = [...this.standing.values()]
      .filter(({ beam }) => beam.to === 1)
      .toSorted((a, b) => camera.depth(b.x, b.y) - camera.depth(a.x, a.y))
    const taken: Spot[] = []
    let moving = false
    for (const standing of asks) {
      let more = 0
      const spot = () => camera.at([standing.x, standing.y, topOf(standing) + standing.high + more])
      const isTaken = () => {
        const [x, y] = spot()
        return taken.some(([a, b]) => Math.abs(x - a) < 84 && Math.abs(y - b) < 40)
      }
      while (more < 9 && isTaken()) more += 0.7
      taken.push(spot())
      standing.lift.to = more
      moving = ease(standing.lift, share) || moving
    }
    return moving
  }

  /* ---------- the camera ---------- */

  private get middle(): Spot {
    const { top, right, bottom, left } = this.pad
    return [left + (this.width - left - right) / 2, top + (this.height - top - bottom) / 2]
  }

  private target(): { scale: number; x: number; y: number } {
    const all = this.settled(this.standing.values())
    const { shown, current } = this.picture
    const inView = shown ? all.filter(({ stack }) => shown.has(stack.seq)) : all
    // Names keep a readable size, so how much room they need depends on the scale they set.
    let fit = this.fit(inView.length > 0 ? inView : all, 20)
    fit = this.fit(inView.length > 0 ? inView : all, fit.scale)
    const [x, y] = this.middle
    const picked = all.find(({ stack }) => stack.seq === current)
    // A task that's opened comes close enough to see, unless it already is.
    if (picked && this.zoomed === 1 && fit.scale < 17) {
      const [left, top] = this.camera.flat([picked.x, picked.y, topOf(picked) / 2])
      return { scale: 24, x: x - left * 24, y: y - top * 24 }
    }
    return {
      scale: fit.scale * this.zoomed,
      x: x + (fit.x - x) * this.zoomed + this.moved[0],
      y: y + (fit.y - y) * this.zoomed + this.moved[1],
    }
  }

  private fit(all: Standing[], scale: number): { scale: number; x: number; y: number } {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
    const take = (point: Point) => {
      const [x, y] = this.camera.flat(point)
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
    for (const { x, y, blocks, stack, beam, high } of all) {
      const half = EDGE + 0.4
      take([x - half, y - half, 0])
      take([x + half, y - half, 0])
      take([x + half, y + half, 0])
      take([x - half, y + half, 0])
      const { places } = this.picture
      const built = places || stack.status === 'done' ? blocks.length : stack.done + 1
      const tall = blocks.reduce((z, _, i) => z + (i < built ? TALL : FLAT), BASE)
      take([x, y, tall + (beam.to || places ? Math.max(2, high) + 1.6 : 1.8)])
    }
    for (const [path, standing] of this.byFile(all)) {
      const { corners } = this.nameOf(path, standing, scale)
      corners.forEach(take)
    }
    if (left > right) return { scale: 30, x: this.middle[0], y: this.middle[1] }
    const { pad, width, height } = this
    const fit = Math.min(
      (width - pad.left - pad.right) / (right - left),
      (height - pad.top - pad.bottom) / (bottom - top),
      this.picture.only ? PART : CLOSE,
    )
    return {
      scale: fit,
      x: this.middle[0] - ((left + right) / 2) * fit,
      y: this.middle[1] - ((top + bottom) / 2) * fit,
    }
  }

  // The ones that are staying, where they'll come to rest.
  private settled(all: Iterable<Standing>): Standing[] {
    return [...all]
      .filter(({ here }) => here.to === 1)
      .map((standing) => ({ ...standing, x: standing.at[0], y: standing.at[1] }))
  }

  private byFile(all: Iterable<Standing>): Map<string, Standing[]> {
    const files = new Map<string, Standing[]>()
    for (const standing of all) {
      const file = files.get(standing.stack.path)
      if (file) file.push(standing)
      else files.set(standing.stack.path, [standing])
    }
    return files
  }

  // Where a file's name lies on the ground: along the front of its nearest row, from its left end.
  private nameOf(path: string, all: Standing[], scale: number) {
    const turn = Math.round((this.camera.yaw - REST) / QUARTER)
    const [cos, sin] = [Math.round(Math.cos(turn * QUARTER)), Math.round(Math.sin(turn * QUARTER))]
    // The ground's directions towards the camera and to its right.
    const [down, along] = [
      [cos, -sin],
      [-sin, -cos],
    ] as const
    const on = ({ x, y }: Standing, [a, b]: readonly [number, number]) => x * a + y * b
    const front = Math.max(...all.map((standing) => on(standing, down)))
    const row = all.filter((standing) => on(standing, down) > front - 0.5)
    const start = Math.min(...row.map((standing) => on(standing, along))) - PLATE / 2
    // Never too small to read. A phone holds fewer letters across, and is nearer the eye.
    const size = Math.max(1.5, (this.width > 640 ? 15 : 12) / scale)
    const line = front + EDGE + 0.24 + size * 0.74
    const at = (right: number, below: number): Point => [
      (start + right) * along[0] + (line + below) * down[0],
      (start + right) * along[1] + (line + below) * down[1],
      0,
    ]
    const [folder, name] = this.measure(path)
    const width = (folder + name) * size
    return {
      at,
      size,
      folder: folder * size,
      corners: [at(0, -size), at(width, -size), at(width, size * 0.3), at(0, size * 0.3)],
      // Letters are only readable near a corner, so they fade while it turns.
      shown: Math.max(0, 1 - Math.abs(this.camera.yaw - REST - turn * QUARTER) / 0.4),
    }
  }

  private font(size: number): void {
    if (!this.pen) return
    this.pen.font = `650 ${size}px 'Schibsted Grotesk', sans-serif`
    this.pen.letterSpacing = `${-0.02 * size}px`
  }

  private measure(path: string): readonly [folder: number, name: number] {
    const known = this.widths.get(path)
    if (known || !this.pen) return known ?? [0, 0]
    this.font(100)
    const folder = folderOf(path)
    const widthOf = (text: string) => (this.pen?.measureText(text).width ?? 0) / 100
    const widths = [widthOf(folder), widthOf(path.slice(folder.length))] as const
    this.widths.set(path, widths)
    return widths
  }

  /* ---------- drawing ---------- */

  // Colours come from the styles, so the picture follows the theme like everything else.
  private read(): Colours {
    const { canvas } = this
    const colourOf = (token: string): Colour => {
      canvas.style.color = `var(${token})`
      const [red = 0, green = 0, blue = 0] = Array.from(
        getComputedStyle(canvas).color.matchAll(/[\d.]+/g),
        Number,
      )
      return [red, green, blue]
    }
    const agents: Colour[] = []
    const styles = getComputedStyle(canvas)
    while (styles.getPropertyValue(`--agent-${agents.length}`)) {
      agents.push(colourOf(`--agent-${agents.length}`))
    }
    const colour = (name: keyof typeof TOKENS) => colourOf(TOKENS[name])
    return {
      agents,
      ground: colour('ground'),
      text: colour('text'),
      file: colour('file'),
      fileSide: colour('fileSide'),
      plate: colour('plate'),
      plateSide: colour('plateSide'),
      block: colour('block'),
      blockSide: colour('blockSide'),
      ask: colour('ask'),
      askSide: colour('askSide'),
      held: colour('held'),
      heldSide: colour('heldSide'),
      cast: colour('cast'),
    }
  }

  // Works out where everything is, for as long as the camera keeps still.
  private survey(): void {
    const { camera } = this
    this.order = [...this.standing.values()]
      .filter(({ here }) => here.to === 1 || here.is > 0.01)
      .toSorted((a, b) => camera.depth(a.x, a.y) - camera.depth(b.x, b.y))
    this.files = Array.from(this.byFile(this.order), ([path, all]) => {
      // A name waits where its file is going, and one that's leaving takes its name with it.
      const staying = this.settled(all)
      const name = this.nameOf(path, staying.length > 0 ? staying : all, camera.scale)
      if (staying.length === 0) {
        name.shown *= this.named.is < 1 ? 0 : Math.max(...all.map(({ here }) => here.is))
      }
      return { path, dim: Math.min(...all.map(({ dim }) => dim.is)) * 0.6, name }
    })
    for (const thing of [...this.order, ...this.actors.values()]) thing.box = this.boxOf(thing)
    for (const link of this.links.values()) {
      const { from, to } = link
      link.path = route([from.x / PITCH, from.y / PITCH], [to.x / PITCH, to.y / PITCH])
      link.box = link.path
        .map(([x, y]) => camera.around([x * PITCH, y * PITCH], LINE, 0, 0))
        .reduce(union)
    }
  }

  // Most of what's here stands still, so only the parts where something has changed are painted
  // again, with whatever reaches into them.
  protected draw(): void {
    const { pen, camera } = this
    if (!pen) return
    this.colours ??= this.read()
    const { colours } = this
    // So many parts would take longer to tell apart than to paint.
    this.whole ||= this.changed.size > 250
    if (this.whole) this.survey()
    // Where each was, and where it is now.
    const parts: Box[] = this.whole
      ? [[0, 0, this.width, this.height]]
      : [...this.changed].flatMap((thing) => [thing.box, (thing.box = this.boxOf(thing))])
    const isIn = ({ box }: { box: Box }) => parts.some((part) => touches(box, part))
    // To whole pixels, or the edges of what's painted again would show.
    const { a: ratio } = pen.getTransform()
    const snap = (n: number) => Math.round(n * ratio) / ratio
    pen.save()
    pen.beginPath()
    for (const [left, top, right, bottom] of parts) {
      pen.rect(snap(left), snap(top), snap(right) - snap(left), snap(bottom) - snap(top))
    }
    pen.clip()
    pen.fillStyle = css(colours.ground)
    pen.fillRect(0, 0, this.width, this.height)
    const all = this.order.filter((standing) => standing.here.is > 0.01 && isIn(standing))
    this.drawGrid(pen, colours)
    this.drawFiles(pen, colours, all)
    this.drawLinks(pen, colours, [...this.links.values()].filter(isIn))
    for (const standing of all) this.drawPlate(pen, colours, standing)
    const items = [
      ...all.map((standing) => ({
        depth: camera.depth(standing.x, standing.y),
        draw: () => this.drawStack(pen, colours, standing),
      })),
      ...[...this.actors.values()].filter(isIn).map((actor) => {
        const at = this.positionOf(actor)
        // One in the air is over whatever it passes.
        const over = actor.part < 1 ? 1.4 : 0.4
        return {
          depth: camera.depth(at[0], at[1]) + over,
          draw: () => this.drawAgent(pen, colours, actor, at),
        }
      }),
    ]
    for (const { draw } of items.toSorted((a, b) => a.depth - b.depth)) draw()
    pen.restore()
    this.whole = false
    this.changed.clear()
    this.drawn(
      this.order
        .filter(({ beam }) => beam.is > 0.01)
        .map((standing) => {
          const [x, y] = camera.at([standing.x, standing.y, this.beamTop(standing)])
          const { stack, here, beam, dim } = standing
          // It can always be made out, unless it's on its way out.
          const shown = Math.min(here.is, beam.is) * Math.max(0.25, 1 - dim.is)
          return { seq: stack.seq, x, y, shown }
        }),
    )
  }

  private readonly beamTop = (standing: Standing): number =>
    topOf(standing) + standing.hop + (standing.high + standing.lift.is) * standing.beam.is

  protected drawGrid(pen: CanvasRenderingContext2D, { text }: Colours): void {
    const { camera } = this
    if (camera.scale < BLOCKS) return
    // As far as the canvas's corners, wherever the camera has gone.
    const reach =
      (this.width + this.height + Math.abs(camera.x) + Math.abs(camera.y)) / camera.scale
    const lines = Math.ceil(Math.min(reach, 400) / PITCH)
    pen.beginPath()
    for (let i = -lines; i <= lines; i++) {
      const [at, end] = [(i + 0.5) * PITCH, (lines + 1) * PITCH]
      pen.moveTo(...camera.at([at, -end, 0]))
      pen.lineTo(...camera.at([at, end, 0]))
      pen.moveTo(...camera.at([-end, at, 0]))
      pen.lineTo(...camera.at([end, at, 0]))
    }
    pen.strokeStyle = css(text, 0.12)
    pen.lineWidth = 1
    pen.stroke()
  }

  // Each file has its own ground, with its name beside it.
  private drawFiles(pen: CanvasRenderingContext2D, colours: Colours, all: Standing[]): void {
    const { camera } = this
    const files = this.byFile(all)
    for (const { path, dim } of this.files) {
      const isOver = this.over?.path === path
      const standing = files.get(path)
      if (standing && (this.files.length > 1 || this.picture.only)) {
        for (const z of [-DEPTH, 0]) {
          const face = z < 0 ? colours.fileSide : mix(colours.file, WHITE, isOver ? 0.12 : 0)
          pen.beginPath()
          for (const { x, y, here } of standing) {
            const corners = square(camera, [x, y, z], EDGE * 2 * Math.min(1, here.is * 1.2))
            for (const [i, spot] of corners.entries()) {
              if (i === 0) pen.moveTo(...spot)
              else pen.lineTo(...spot)
            }
            pen.closePath()
          }
          pen.fillStyle = css(mix(face, colours.ground, dim))
          pen.fill()
        }
      }
    }
    for (const file of this.names()) this.drawName(pen, colours, file)
  }

  // The names as strong as they are now. The old ones have gone before the new ones come, and go from
  // however strong they were, if it's all sent somewhere else again on the way.
  private names(): Named[] {
    const { is } = this.named
    const at = (files: Named[], part: number) =>
      part > 0
        ? files.map((file) => ({ ...file, name: { ...file.name, shown: file.name.shown * part } }))
        : []
    return [...at(this.old, 1 - is * 3), ...at(this.files, is * 1.5 - 0.5)]
  }

  private drawName(
    pen: CanvasRenderingContext2D,
    colours: Colours,
    { path, dim, name }: Named,
  ): void {
    const { camera } = this
    const shown = name.shown * (1 - dim)
    if (shown <= 0) return
    const [x, y] = camera.at(name.at(0, 0))
    const [rightX, rightY] = camera.at(name.at(1, 0))
    const [downX, downY] = camera.at(name.at(0, 1))
    const folder = folderOf(path)
    pen.save()
    pen.transform(rightX - x, rightY - y, downX - x, downY - y, x, y)
    this.font(name.size)
    pen.fillStyle = css(colours.text, 0.65 * shown)
    pen.fillText(folder, 0, 0)
    pen.fillStyle = css(colours.text, shown)
    pen.fillText(path.slice(folder.length), name.folder, 0)
    pen.restore()
  }

  // Dashed until what's needed is done. Then a solid line runs along it to what that frees.
  private drawLinks(pen: CanvasRenderingContext2D, colours: Colours, links: Link[]): void {
    const { camera } = this
    pen.save()
    pen.lineJoin = 'round'
    for (const { from, to, path, open, asks } of links) {
      const here = Math.min(from.here.is, to.here.is) * (to.wait > 0 ? 0 : 1)
      const spots = path.map(([x, y]) => camera.at([x * PITCH, y * PITCH, 0]))
      const length = spots.reduce((sum, [x, y], i) => {
        const [a, b] = spots[i - 1] ?? [x, y]
        return sum + Math.hypot(x - a, y - b)
      }, 0)
      const colour = asks ? colours.ask : colours.text
      const strong = 1 - 0.75 * Math.max(from.dim.is, to.dim.is)
      pen.lineWidth = Math.max(1.6, camera.scale * LINE)
      trace(pen, spots, false)
      if (open.is < 1) {
        const picked = this.picture.current
        const flows = !this.calm && picked !== null && strong > 0.9
        const dash = Math.max(4, camera.scale * 0.32)
        pen.setLineDash([dash, dash])
        // Towards what's waiting, along the ones that lead from or to a picked task.
        pen.lineDashOffset = flows ? -this.clock * dash * 2.4 : 0
        pen.strokeStyle = css(colour, (asks ? 1 : 0.8) * here * strong)
        pen.stroke()
      }
      if (open.is > 0) {
        pen.setLineDash([length * open.is, length + 1])
        pen.lineDashOffset = 0
        pen.strokeStyle = css(colour, (to.stack.status === 'done' ? 0.35 : 1) * here * strong)
        pen.stroke()
      }
    }
    pen.restore()
  }

  private faded(colour: Colour, { ground }: Colours, dim: number): Colour {
    return mix(colour, ground, dim * 0.72)
  }

  private drawBox(
    pen: CanvasRenderingContext2D,
    at: Point,
    [width, height]: readonly [number, number],
    look: { face: Colour; side: Colour; fill?: number; line?: string; turn?: number },
  ): void {
    const { face, side, fill = 1, line, turn = 0 } = look
    for (const { corners, shade } of facesOf(this.camera, at, width, height, turn)) {
      trace(pen, corners)
      const colour = css(mix(face, side, Math.min(1, shade * 2)), fill)
      pen.fillStyle = colour
      pen.fill()
      // Two faces that only just meet would let what's behind show between them.
      pen.strokeStyle = line ?? colour
      pen.lineWidth = line ? 1.3 : 0.6
      if (line || fill > 0.98) pen.stroke()
    }
  }

  private isOver({ stack: { seq } }: Standing): boolean {
    return this.over?.seq === seq || this.picture.current === seq
  }

  private drawPlate(pen: CanvasRenderingContext2D, colours: Colours, standing: Standing): void {
    const { x, y, here, held, dim, hop, blocks } = standing
    const face = mix(colours.plate, colours.held, held.is)
    this.drawBox(pen, [x, y, hop * 0.35], [PLATE * Math.min(1, 0.6 + here.is * 0.4), BASE], {
      face: this.faded(mix(face, WHITE, this.isOver(standing) ? 0.16 : 0), colours, dim.is),
      side: this.faded(mix(colours.plateSide, colours.heldSide, held.is), colours, dim.is),
      fill: here.is,
    })
    if (this.camera.scale < DETAIL) return
    // The shadow of what's built, which falls no further than the plate.
    const up = blocks.filter(({ built, above }) => built.is > 0.5 && above < 1).length * TALL
    if (up === 0) return
    const far = Math.min(up * 0.4, 2)
    const { yaw } = this.camera
    const shift: Spot = [-Math.cos(yaw) * far, Math.sin(yaw) * far]
    pen.save()
    trace(pen, square(this.camera, [x, y, BASE], PLATE))
    pen.clip()
    pen.beginPath()
    for (let i = 0; i <= 4; i++) {
      const part: Point = [x + (shift[0] * i) / 4, y + (shift[1] * i) / 4, BASE]
      const corners = square(this.camera, part, BLOCK)
      for (const [j, spot] of corners.entries()) {
        if (j === 0) pen.moveTo(...spot)
        else pen.lineTo(...spot)
      }
      pen.closePath()
    }
    pen.fillStyle = css(
      mix(colours.cast, colours.heldSide, held.is),
      0.45 * here.is * (1 - dim.is * 0.7),
    )
    pen.fill()
    pen.restore()
  }

  private drawStack(pen: CanvasRenderingContext2D, colours: Colours, standing: Standing): void {
    const { stack, x, y, blocks, here, dim, hop } = standing
    const { scale } = this.camera
    const over = this.isOver(standing) ? 0.2 : 0
    const seen = 1 - dim.is * 0.75
    const waits = stack.status === 'waiting'
    const working = stack.status === 'claimed'
    let z = BASE + hop
    const planned = (person: boolean, height: number, now: boolean) => {
      const beat = this.calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.clock * 3.6 + stack.seq)
      const fill = (person ? 0.34 : 0.1) + (now ? 0.12 + 0.3 * beat : 0) + over * 0.4
      const strength = (person ? 0.95 : waits ? 0.5 : 0.9) * (scale < DETAIL ? 0.7 : 1)
      const line = person ? colours.ask : colours.text
      this.drawBox(pen, [x, y, z], [BLOCK, height], {
        face: line,
        side: colours.ground,
        fill: fill * here.is * seen,
        line: css(line, strength * here.is * seen),
      })
    }
    const solid = (at: number, height: number, ask: number, fill: number) =>
      this.drawBox(pen, [x, y, at], [BLOCK, height], {
        face: this.faded(mix(mix(colours.block, colours.ask, ask), WHITE, over), colours, dim.is),
        side: this.faded(mix(colours.blockSide, colours.askSide, ask), colours, dim.is),
        fill: fill * here.is,
      })
    if (scale < BLOCKS) {
      // Too small for its blocks, so what's built is one solid and what's left is another.
      const up = blocks.filter(({ built }) => built.is > 0.5)
      const asks = blocks.some(({ ask }) => ask.is > 0.5) ? 1 : 0
      if (up.length > 0) solid(z, up.length * TALL, asks, 1)
      z += up.length * TALL
      if (up.length < blocks.length) planned(false, (blocks.length - up.length) * FLAT, false)
    } else {
      for (const [i, block] of blocks.entries()) {
        const height = heightOf(block)
        if (block.built.is < 0.98) planned(block.person, height, working && i === stack.done)
        if (block.built.is > 0.02) {
          solid(z + block.above, height - SEAM, block.ask.is, Math.min(1, block.built.is * 1.4))
        }
        z += height
      }
      if (stack.status === 'done' && scale >= DETAIL) this.drawTick(pen, colours, standing, z)
    }
    if (standing.beam.is > 0.01) this.drawBeam(pen, colours, standing)
  }

  private drawTick(
    pen: CanvasRenderingContext2D,
    colours: Colours,
    { stack, x, y, blocks, dim }: Standing,
    top: number,
  ): void {
    if (blocks.some(({ built, above }) => built.is < 0.9 || above > 0.05)) return
    const sits = ({ worker, part }: Actor) => worker.task === stack.seq && part >= 1
    if ([...this.actors.values()].some(sits)) return
    const { yaw, scale } = this.camera
    const [cos, sin] = [Math.cos(yaw), Math.sin(yaw)]
    const spots = (
      [
        [-0.62, 0.02],
        [-0.12, 0.5],
        [0.66, -0.52],
      ] as const
    ).map(([u, v]) => this.camera.at([x + u * cos + v * sin, y - u * sin + v * cos, top - SEAM]))
    trace(pen, spots, false)
    pen.strokeStyle = css(this.faded(colours.file, colours, dim.is))
    pen.lineWidth = scale * 0.24
    pen.lineJoin = pen.lineCap = 'round'
    pen.stroke()
  }

  // The light over whatever someone has to answer. The more that waits for it, the taller it is.
  private drawBeam(pen: CanvasRenderingContext2D, colours: Colours, standing: Standing): void {
    const { stack, x, y, blocks, beam, hop, dim } = standing
    const foot = BASE + (Math.min(stack.done, blocks.length - 1) + 1) * TALL + hop
    const top = this.beamTop(standing)
    const seen = beam.is * (1 - dim.is * 0.7)
    const pulse = this.calm ? 0.9 : 0.8 + 0.2 * Math.sin(this.clock * 2.2 + stack.seq)
    const light = pen.createLinearGradient(
      0,
      this.camera.at([x, y, foot])[1],
      0,
      this.camera.at([x, y, top])[1],
    )
    light.addColorStop(0, css(colours.ask, 0.95 * seen * pulse))
    light.addColorStop(1, css(colours.ask, 0))
    for (const { corners } of facesOf(this.camera, [x, y, foot], 1.5, top - foot).slice(0, 2)) {
      trace(pen, corners)
      pen.fillStyle = light
      pen.fill()
    }
    if (this.calm) return
    for (let i = 0; i < 3; i++) {
      const part = (this.clock * 0.32 + i / 3 + stack.seq * 0.13) % 1
      const at: Point = [
        x + Math.sin(i * 2.4 + stack.seq) * 0.35,
        y + Math.cos(i * 2.4) * 0.35,
        foot + part * (top - foot),
      ]
      this.drawBox(pen, at, [0.24, 0.24], {
        face: mix(colours.ask, WHITE, 0.7),
        side: colours.ask,
        fill: Math.sin(Math.PI * part) * seen,
      })
    }
  }

  private drawAgent(
    pen: CanvasRenderingContext2D,
    colours: Colours,
    actor: Actor,
    [x, y, z]: Point,
  ): void {
    const { worker, part, here, seed } = actor
    const { camera, clock, calm } = this
    const { scale } = camera
    const flying = part < 1
    const awake = worker.doing === 'working' || flying
    const live = awake && !flying && !calm
    const dim = this.standing.get(worker.task)?.dim.is ?? 0
    const beat = live ? Math.abs(Math.sin(clock * 4.2 + seed)) : 0
    const breath = awake || calm ? 0 : Math.sin(clock * 1.6 + seed) * 0.03
    const tall = CUBE * (live ? 0.86 + 0.14 * Math.min(1, beat * 2) : 0.95 + breath)
    const own = colours.agents[worker.colour % Math.max(1, colours.agents.length)] ?? colours.text
    pen.globalAlpha = here.is
    if (scale >= DETAIL) {
      // Small blocks keep arriving while it works, so working looks different from waiting.
      if (live) this.drawArriving(pen, colours, [x, y, z], seed)
      trace(pen, square(camera, [x, y, z], CUBE * 0.95))
      pen.fillStyle = css(colours.cast, flying ? 0.15 : 0.35)
      pen.fill()
    }
    const at: Point = [x, y, z + beat * 0.34]
    const turn = REST - camera.yaw
    const face = this.faded(own, colours, dim * 0.9)
    this.drawBox(pen, at, [CUBE, tall], { face, side: mix(face, INK, 0.75), turn })
    if (scale >= 9)
      this.drawEyes(pen, colours, actor, facesOf(camera, at, CUBE, tall, turn)[1]?.corners, awake)
    pen.globalAlpha = 1
  }

  private drawArriving(
    pen: CanvasRenderingContext2D,
    colours: Colours,
    [x, y, z]: Point,
    seed: number,
  ): void {
    for (let i = 0; i < 2; i++) {
      const time = this.clock * 0.55 + i / 2 + seed
      const part = time % 1
      const near = part * part * (3 - 2 * part)
      const angle = Math.floor(time) * 2.4 + i * 3.1
      const far = 2.5 * (1 - near) + 0.5
      const at: Point = [
        x + Math.cos(angle) * far,
        y + Math.sin(angle) * far,
        BASE + (z - BASE + 0.1) * near + Math.sin(Math.PI * part) * 1.7,
      ]
      this.drawBox(pen, at, [0.36, 0.36], {
        face: colours.block,
        side: colours.blockSide,
        fill: Math.min(1, part * 5, (1 - part) * 6),
        turn: part * 3,
      })
    }
  }

  // On the side that faces you, and closed while it has nothing to do.
  private drawEyes(
    pen: CanvasRenderingContext2D,
    colours: Colours,
    { seed }: Actor,
    side: Spot[] | undefined,
    awake: boolean,
  ): void {
    const [a, b, , d] = side ?? []
    if (!a || !b || !d) return
    // Corners go round the cube, so the first can be on the right.
    const [left, right] = a[0] < b[0] ? [a, b] : [b, a]
    const rise = d[1] - a[1]
    const on = (across: number, up: number): Spot => [
      left[0] + (right[0] - left[0]) * across,
      left[1] + (right[1] - left[1]) * across + rise * up,
    ]
    const patch = (x: number, y: number, width: number, height: number, colour: Colour) => {
      trace(pen, [on(x, y), on(x + width, y), on(x + width, y + height), on(x, y + height)])
      pen.fillStyle = css(colour)
      pen.fill()
    }
    const blinks = !this.calm && (this.clock * 0.31 + seed) % 1 < 0.035
    for (const x of [0.2, 0.58]) {
      if (!awake || blinks) patch(x, 0.47, 0.22, 0.09, awake ? colours.text : INK)
      else {
        patch(x, 0.4, 0.22, 0.36, WHITE)
        patch(x + 0.08, 0.44, 0.12, 0.2, INK)
      }
    }
  }
}
