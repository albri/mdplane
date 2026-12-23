// The claims demo: agents hop onto the release checklist's tasks. There's room for one on each, so
// whoever gets there second bounces off and tries the next, and one that goes quiet loses its place.
import { $, $as, motionOK } from './dom.ts'
import { eyes, faces, flat, type Size, type Spot } from './iso.ts'

const CUBE = 1.2
const TASK: Size = [6, 1.7, 0.5]
// Along a task: where its agent sits, and where the next one stands to try it.
const [SEAT, LANE] = [0.3, -2.1]
// Out of the way, for an agent with nothing to do.
const ASIDE: Spot = [-3.6, 3.85]

// In the order they come, so that the two timelines under the picture tell what happens in it.
const CREW = [
  ['codex@ci', 1],
  ['opencode@vps', 3],
  ['gemini@desktop', 4],
  ['claude@laptop', 2],
] as const

interface Pose {
  x: number
  y: number
  z: number
  // Less than nothing is a stretch.
  squash: number
  shown: number
}

const make = (name: string, className = '') => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name)
  el.setAttribute('class', className)
  return el
}

const outline = (els: Element[], shapes: string[]) => {
  for (const [i, el] of els.entries()) el.setAttribute('d', shapes[i] ?? '')
}

class Agent {
  readonly name: string
  readonly el = make('g', 'block is-agent')
  readonly pose: Pose
  awake = true
  private readonly parts = ['', '', '', 'eye', 'look'].map((name) => make('path', name))

  constructor(name: string, colour: number, y: number) {
    this.name = name
    this.pose = { x: LANE, y, z: 2.4, squash: 0, shown: 0 }
    this.el.setAttribute('data-colour', String(colour))
    this.el.append(...this.parts)
  }

  draw(): void {
    const { x, y, z, squash, shown } = this.pose
    const [wide, tall] = [CUBE * (1 + squash * 0.35), CUBE * (1 - squash)]
    const spot: Spot = [x - (wide - CUBE) / 2, y - (wide - CUBE) / 2, z]
    outline(this.parts, [...faces(spot, [wide, wide, tall]), ...eyes(spot, wide, this.awake, tall)])
    this.el.setAttribute('opacity', String(shown))
  }
}

class Task {
  readonly name: string
  readonly y: number
  // Whoever has claimed it, from the moment they jump.
  holder: Agent | null = null
  // How much of the claim is left, once they've landed.
  left = 0
  readonly els: Element[]
  private readonly blocks = [make('g'), make('g', 'block is-built')]
  private readonly label = make('text')

  constructor(name: string, row: number) {
    this.name = name
    this.y = row * 2.4
    for (const block of this.blocks) block.append(make('path'), make('path'), make('path'))
    this.label.setAttribute('transform', flat([2.3, this.y + 1.02, TASK[2]]))
    this.els = [...this.blocks, this.label]
    this.draw()
  }

  draw(): void {
    const { left, blocks, label } = this
    const [length, depth, height] = TASK
    blocks[0]?.setAttribute('class', `block ${left ? 'is-mid' : 'is-planned'}`)
    for (const [i, share] of [1, left].entries()) {
      outline(
        Array.from(blocks[i]?.children ?? []),
        share ? faces([0, this.y], [length * share, depth, height]) : [],
      )
    }
    label.setAttribute('class', left ? 'task' : 'on-ground')
    label.textContent = left && left < 1 ? `${Math.ceil(left * 10)} min` : `Task ${this.name}`
  }
}

export function initClaimsDemo(): void {
  const picture = $as(SVGSVGElement, '#claims .figure')
  const out = $('#claims-out')
  const tasks = ['#2', '#4', '#5'].map((name, row) => new Task(name, row))
  const agents: Agent[] = []
  let aside: Agent | null = null

  // The file's plate stays.
  picture.replaceChildren(
    ...Array.from(picture.children).slice(0, 1),
    ...tasks.flatMap(({ els }) => els),
  )

  // Presses wait for each other, and hurry the ones before them.
  let presses = 0
  const run = (ms: number, step: (k: number) => void) =>
    new Promise<void>((resolve) => {
      let k = 0
      let last: number | null = null
      const next = (now: number) => {
        k = Math.min(1, k + (Math.min(50, now - (last ?? now)) * Math.max(1, presses)) / ms)
        last = now
        step(k)
        if (k < 1) requestAnimationFrame(next)
        else resolve()
      }
      if (motionOK()) requestAnimationFrame(next)
      else {
        step(1)
        resolve()
      }
    })

  // Whoever is further down the picture is in front.
  const arrange = () => {
    const order = agents.toSorted((a, b) => a.pose.y - a.pose.x - (b.pose.y - b.pose.x))
    const els = order.map(({ el }) => el)
    if (els.some((el, i) => el !== picture.children[picture.children.length - els.length + i])) {
      picture.append(...els)
    }
  }
  const move = (agent: Agent, to: Partial<Pose>, ms: number, high = 0) => {
    const { pose } = agent
    const from = { ...pose }
    return run(ms, (k) => {
      for (const key of ['x', 'y', 'z', 'squash', 'shown'] as const) {
        const end = to[key]
        if (end !== undefined) pose[key] = from[key] + (end - from[key]) * k
      }
      if (high) pose.z = from.z + ((to.z ?? from.z) - from.z) * k + high * 4 * k * (1 - k)
      agent.draw()
      arrange()
    })
  }
  const land = async (agent: Agent) => {
    await move(agent, { squash: 0.28 }, 70)
    await move(agent, { squash: 0 }, 140)
  }
  const hop = async (agent: Agent, to: Partial<Pose>, ms: number, high: number) => {
    await move(agent, { squash: 0.2 }, 80)
    await move(agent, { ...to, squash: -0.08 }, ms, high)
  }

  const enter = async (y = 0.25) => {
    const [name, colour] =
      CREW.find(([who]) => !agents.some((agent) => agent.name === who)) ?? CREW[0]
    const agent = new Agent(name, colour, y)
    agents.push(agent)
    await move(agent, { z: 0, shown: 1 }, 340, 0.6)
    await land(agent)
    return agent
  }
  const take = async (agent: Agent, task: Task) => {
    task.holder = agent
    await hop(agent, { x: SEAT, y: task.y + 0.25, z: TASK[2] }, 420, 1.3)
    task.left = 1
    task.draw()
    await land(agent)
  }
  // Into whoever has it, and back down with its eyes shut. It's straight off again, so it lands on the
  // crouch before its next hop.
  const bounce = async (agent: Agent, task: Task) => {
    await hop(agent, { x: SEAT - CUBE, y: task.y + 0.25, z: 0.9 }, 220, 0.5)
    agent.awake = false
    if (task.holder) {
      const { holder } = task
      void move(holder, { x: SEAT + 0.16 }, 60).then(() => move(holder, { x: SEAT }, 180))
    }
    await move(agent, { x: LANE - 0.4, z: 0 }, 320, 0.6)
    agent.awake = true
  }

  // Tries each task until one is free, and says how that went.
  const claim = async (agent: Agent): Promise<string> => {
    const taken: string[] = []
    for (const task of tasks) {
      // oxlint-disable no-await-in-loop -- it tries them one after another
      if (taken.length > 0) await hop(agent, { x: LANE, y: task.y + 0.25 }, 240, 0.5)
      if (!task.holder) {
        await take(agent, task)
        const others = `${taken.join(' and ')} ${taken.length > 1 ? 'are' : 'is'} taken, so `
        return `${taken.length > 0 ? others : ''}${agent.name} claims ${task.name} for 10 minutes.`
      }
      await bounce(agent, task)
      taken.push(task.name)
      // oxlint-enable no-await-in-loop
    }
    aside = agent
    await hop(agent, { x: ASIDE[0], y: ASIDE[1] }, 300, 0.6)
    await land(agent)
    return `All three are taken, so ${agent.name} waits.`
  }
  const lapse = async (task: Task, agent: Agent): Promise<string> => {
    agent.awake = false
    agent.draw()
    say(`${agent.name} goes quiet, and its 10 minutes run out.`)
    await run(2200, (k) => {
      task.left = 1 - k
      task.draw()
    })
    task.holder = null
    await move(agent, { x: LANE + 0.1, z: 0 }, 340, 0.3)
    await land(agent)
    await move(agent, { shown: 0 }, 260)
    agents.splice(agents.indexOf(agent), 1)
    agent.el.remove()
    if (!aside) return `${agent.name} went quiet, so ${task.name} is free again.`
    const next = aside
    aside = null
    await take(next, task)
    return `${agent.name} went quiet, so ${next.name} claims ${task.name}.`
  }

  const say = (text: string) => {
    out.textContent = text
  }

  // The first two go for the same task.
  let begun = false
  const begin = async () => {
    if (begun) return
    begun = true
    const [first, second] = await Promise.all([enter(), enter(2)])
    const [task] = tasks
    if (!task) return
    const taking = take(first, task)
    await run(230, () => {})
    await Promise.all([taking, claim(second)])
    say(`${first.name} got to #2 first, so ${second.name} claims #4.`)
  }
  const send = async () => say(await claim(aside ?? (await enter())))
  const quiet = async () => {
    // The last to claim one, so that everyone has a turn.
    const agent = agents.findLast((one) => tasks.some(({ holder }) => holder === one))
    const task = tasks.find(({ holder }) => holder === agent)
    if (agent && task) say(await lapse(task, agent))
    else await send()
  }

  let turns: Promise<unknown> = Promise.resolve()
  const press = (does: () => Promise<unknown>) => () => {
    // Only what people ask for is read out.
    out.ariaLive = 'polite'
    if (presses > 3) return
    presses++
    turns = turns.then(async () => {
      await begin()
      await does()
      presses--
    })
  }
  $('[data-claims="send"]').addEventListener('click', press(send))
  $('[data-claims="quiet"]').addEventListener('click', press(quiet))

  // They come by themselves the first time all of the picture is in view.
  if (!motionOK()) {
    turns = begin()
    return
  }
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return
      seen.disconnect()
      turns = turns.then(begin)
    },
    { threshold: 0.95 },
  )
  seen.observe(picture)
}
