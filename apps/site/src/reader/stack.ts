// A task as the stack of blocks that stands for it wherever it's drawn: a block for each step.
import { type Agent, type Model, needsAnswer, questionOf, stepsOf, type Task } from '../model.ts'

export type Stack = {
  seq: number
  path: string
  status: 'asks' | 'claimed' | 'open' | 'waiting' | 'done' | 'cancelled'
  // One for each step, or one for a task without any, and whether it's a person's to do.
  blocks: boolean[]
  done: number
  needs: number[]
}

export function statusOf(task: Task): Stack['status'] {
  return needsAnswer(task) || task.status === 'stuck' ? 'asks' : task.status
}

// What the counts under the overview and over a phone's board call it. A cancelled task isn't counted.
export type Kind = 'asks' | 'claimed' | 'open' | 'done'
export function kindOf(status: Stack['status']): Kind | null {
  if (status === 'cancelled') return null
  return status === 'waiting' ? 'open' : status
}

export function stackOf(task: Task, model: Model): Stack {
  const steps = stepsOf(task.body)
  return {
    seq: task.seq,
    path: task.path,
    status: statusOf(task),
    blocks: (steps.length > 0 ? steps : [task.body]).map((step) => questionOf(step) !== null),
    done: task.steps.done,
    needs: model.needs.get(task.seq) ?? [],
  }
}

// What's become of each block: built, waiting for a person, or planned.
export function blocksOf({ status, blocks, done }: Stack): Array<'built' | 'asks' | 'planned'> {
  // An agent stuck after its last step is stuck on that one.
  const asking = status === 'asks' ? Math.min(done, blocks.length - 1) : -1
  return blocks.map((_, i) =>
    i === asking ? 'asks' : status === 'done' || i < done ? 'built' : 'planned',
  )
}

// An agent that's said nothing for this long may have stopped.
const QUIET = 5 * 60_000

// Whether an agent has a task, and whether it's been heard from lately.
export function doingOf(
  { latest, task }: Pick<Agent, 'latest' | 'task'>,
  now: number,
): 'working' | 'quiet' | 'idle' {
  if (!task) return 'idle'
  return now - Date.parse(latest.at) > QUIET ? 'quiet' : 'working'
}
