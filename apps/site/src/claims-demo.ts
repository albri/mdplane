// The claims demo: agents hop onto the release checklist's tasks. There's room for one on each, so
// whoever gets there second bounces off and tries the next, and one that goes quiet loses its place.
import { Agent, make, outline } from './agents.ts'
import { $, $as } from './dom.ts'
import { faces, flat, type Size, type Spot } from './iso.ts'
import { all, type Director, later, over, type Play } from './play.ts'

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
type Who = (typeof CREW)[number]

class Racer extends Agent {
  readonly name: string
  readonly who: Who

  constructor(who: Who, y: number) {
    const [name, colour] = who
    super(colour, CUBE, [LANE, y])
    this.who = who
    this.name = name
  }
}

class Task {
  readonly name: string
  readonly y: number
  // Whoever has claimed it, from the moment they jump.
  holder: Racer | null = null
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
        blocks[i]?.children ?? [],
        share ? faces([0, this.y], [length * share, depth, height]) : [],
      )
    }
    label.setAttribute('class', left ? 'task' : 'on-ground')
    label.textContent = left && left < 1 ? `${Math.ceil(left * 10)} min` : `Task ${this.name}`
  }
}

export function race(picture: SVGSVGElement, say: (text: string) => void) {
  const tasks = ['#2', '#4', '#5'].map((name, row) => new Task(name, row))
  const agents: Racer[] = []
  // Whoever goes quiet joins the end, so it isn't the next to come.
  const away: Who[] = [...CREW]
  let aside: Racer | null = null

  // The file's plate stays.
  picture.replaceChildren(
    ...Array.from(picture.children).slice(0, 1),
    ...tasks.flatMap(({ els }) => els),
  )

  // Whoever is further down the picture is in front.
  const arrange = () => {
    const order = agents.toSorted((a, b) => a.pose.y - a.pose.x - (b.pose.y - b.pose.x))
    const els = order.map(({ el }) => el)
    if (els.some((el, i) => el !== picture.children[picture.children.length - els.length + i])) {
      picture.append(...els)
    }
  }

  const add = (y = 0.25) => {
    const agent = new Racer(away.shift() ?? CREW[0], y)
    agent.drawn = arrange
    agents.push(agent)
    return agent
  }
  function* take(agent: Racer, task: Task): Play {
    task.holder = agent
    yield* agent.hop({ x: SEAT, y: task.y + 0.25, z: TASK[2] }, 420, 1.3)
    task.left = 1
    task.draw()
    yield* agent.land()
  }
  function* nudge(agent: Racer): Play {
    yield* agent.move({ x: SEAT + 0.16 }, 60)
    yield* agent.move({ x: SEAT }, 180)
  }
  // Tries each task until one is free, and says how that went. It's straight off again when it bounces,
  // so it lands on the crouch before its next hop.
  function* claim(agent: Racer): Generator<undefined, string, number> {
    const taken: string[] = []
    for (const task of tasks) {
      if (taken.length > 0) yield* agent.hop({ x: LANE, y: task.y + 0.25 }, 240, 0.5)
      if (!task.holder) {
        yield* take(agent, task)
        const others = `${taken.join(' and ')} ${taken.length > 1 ? 'are' : 'is'} taken, so `
        return `${taken.length > 0 ? others : ''}${agent.name} claims ${task.name} for 10 minutes.`
      }
      yield* agent.hop({ x: SEAT - CUBE, y: task.y + 0.25, z: 0.9 }, 220, 0.5)
      yield* all(agent.recoil({ x: LANE - 0.4 }), nudge(task.holder))
      taken.push(task.name)
    }
    aside = agent
    yield* agent.hop({ x: ASIDE[0], y: ASIDE[1] }, 300, 0.6)
    yield* agent.land()
    return `All three are taken, so ${agent.name} waits.`
  }

  return {
    // The first two go for the same task.
    *begin(): Play {
      const [first, second] = [add(), add(2)]
      const [task] = tasks
      yield* all(first.enter(), second.enter())
      if (!task) return
      const claimed = function* (): Play {
        yield* claim(second)
      }
      yield* all(take(first, task), later(230, claimed()))
      say(`${first.name} got to #2 first, so ${second.name} claims #4.`)
    },

    *send(): Play {
      const agent = aside ?? add()
      if (agent !== aside) yield* agent.enter()
      say(yield* claim(agent))
    },

    // The last to claim one, so that everyone has a turn.
    *quiet(): Play {
      const agent = agents.findLast((one) => tasks.some(({ holder }) => holder === one))
      const task = tasks.find(({ holder }) => holder === agent)
      if (!agent || !task) return yield* this.send()
      agent.awake = false
      agent.draw()
      say(`${agent.name} goes quiet, and its 10 minutes run out.`)
      yield* over(2200, (k) => {
        task.left = 1 - k
        task.draw()
      })
      task.holder = null
      yield* agent.move({ x: LANE + 0.1, z: 0 }, 340, 0.3)
      yield* agent.land()
      yield* agent.move({ shown: 0 }, 260)
      agents.splice(agents.indexOf(agent), 1)
      away.push(agent.who)
      agent.el.remove()
      if (!aside) return say(`${agent.name} went quiet, so ${task.name} is free again.`)
      const next = aside
      aside = null
      yield* take(next, task)
      say(`${agent.name} went quiet, so ${next.name} claims ${task.name}.`)
    },
  }
}

export function initClaimsDemo(director: Director): void {
  const picture = $as(SVGSVGElement, '#claims .figure')
  const out = $('#claims-out')
  const scene = race(picture, (text) => {
    out.textContent = text
  })
  director.show(picture, () => scene.begin())
  for (const name of ['send', 'quiet'] as const) {
    $(`[data-claims="${name}"]`).addEventListener('click', () => {
      // Only what people ask for is read out.
      out.ariaLive = 'polite'
      director.press(picture, () => scene[name]())
    })
  }
}
