// A picture for where there's nothing to show, of what the overview would have there: a file's plate
// with the workspace's own agents asleep on it, with what's only planned, or with nothing at all.
import { html, svg, type TemplateResult } from 'lit-html'
import { agent, solid } from './blocks.ts'
import type { None } from './parts.ts'

// How wide the plate is, and an agent on it. Three stand side by side, and fewer in the middle.
const WIDE = 3.6
const SIZE = 0.8
export const RESTING = 3

const plate = (kind: string) => solid(kind, [0, 0, -0.24], [WIDE, WIDE, 0.24])
// In the middle, `up` from the ground.
const middle = (kind: string, size: number, tall: number, up = 0) =>
  solid(kind, [(WIDE - size) / 2, (WIDE - size) / 2, up], [size, size, tall])

// `orders` are the colours of the agents there are.
function standing(what: None, orders: number[]): unknown {
  switch (what) {
    case 'claimed': {
      const first = (WIDE - orders.length) / 2 + (1 - SIZE) / 2
      return orders.map((order, i) => agent(order, [first + i, first + i], SIZE, false))
    }
    case 'done':
      return [0, 1, 2].map((i) => middle('planned', 1.2, 0.5, i * 0.5))
    case 'match':
      return middle('absent', 1.2, 1.2)
    default:
      return ''
  }
}

export const picture = (what: None, orders: number[]): TemplateResult =>
  html`<svg class="empty" viewBox="-2 -86 253.4 170" aria-hidden="true">
    ${plate(what === 'files' ? 'absent' : 'plate')}${svg`${standing(what, orders)}`}
  </svg>`
