// The overview's solids at the size of a line of text: an agent's cube, and a task's stack with
// whoever is working on it on top.
import { nothing, svg, html, type TemplateResult } from 'lit-html'
import { eyes, faces, type Size, type Spot } from '../iso.ts'
import { blocksOf, type Stack } from './stack.ts'

// Colours there are for agents, in the styles. They're handed out in the order agents arrive, so
// the first few never share one.
export const COLOURS = 9

export const solid = (kind: string, spot: Spot, size: Size) =>
  svg`<g class=${`block is-${kind}`}>${faces(spot, size).map((d) => svg`<path d=${d}></path>`)}</g>`

export function agent(order: number, spot: Spot, size: number, awake: boolean): TemplateResult {
  const [whites, looks] = eyes(spot, size, awake)
  return svg`<g class="block is-agent" data-colour=${order % COLOURS}>
    ${faces(spot, [size, size, size]).map((d) => svg`<path d=${d}></path>`)}
    <path class="eye" d=${whites}></path><path class="look" d=${looks}></path>
  </g>`
}

// Its name is always beside it, so this is only for the eye.
export const cube = (order: number, { small = false, awake = true } = {}): TemplateResult =>
  html`<svg class=${small ? 'av is-small' : 'av'} viewBox="-1 -61 71.3 82" aria-hidden="true">
    ${agent(order, [0, 0], 1, awake)}
  </svg>`

// How tall a block is, and how tall a stack can get before its blocks are drawn thinner.
const TALL = 0.36
const MOST = 2.9
const AGENT = 0.68

// `order` is the colour of the agent working on it, if one is.
export function stack(task: Stack, order: number | null = null): TemplateResult {
  const kinds = blocksOf(task)
  const tall = Math.min(TALL, MOST / kinds.length)
  const seam = tall * 0.12
  const up = kinds.filter((kind) => kind !== 'planned').length
  const top = Math.max(kinds.length * tall, order === null ? 0 : up * tall + AGENT)
  const draw = (which: (kind: string) => boolean) =>
    kinds.map((kind, i) =>
      which(kind)
        ? solid(
            kind === 'planned' && task.blocks[i] ? 'planned is-person' : kind,
            [0, 0, i * tall],
            [1, 1, kind === 'planned' ? tall : tall - seam],
          )
        : nothing,
    )
  // The agent goes in front of what's planned around it, or its lines would hide it at this size.
  return html`<svg
    class="task-stack"
    viewBox=${`-1 ${-21 - top * 40} 71.3 ${top * 40 + 42}`}
    aria-hidden="true"
  >
    ${draw((kind) => kind !== 'planned')}${draw((kind) => kind === 'planned')}
    ${
      order === null
        ? nothing
        : agent(order, [(1 - AGENT) / 2, (1 - AGENT) / 2, up * tall], AGENT, true)
    }
  </svg>`
}
