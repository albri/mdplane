// What is worth calling someone back for. The server uses this for push notifications and the
// reader for the ones a page makes itself, so both say the same thing.
import type { Entry, TaskView } from './generated/types.gen.ts'
import { isUnfinished, questionOf } from './tasks.ts'

// A task with the entry that put it where it is: the one that added it, the claim that took it, the
// stuck, response or cancel that ended that claim, or the answer to the stuck.
export type Turned = Pick<TaskView, 'seq' | 'status' | 'body'> & {
  turn: Pick<Entry, 'seq' | 'author' | 'body'> & Partial<Pick<Entry, 'type'>>
}
export type News = { seq: number; text: string }

// What a push message carries, encrypted, to the reader's service worker: the workspace's ID, what
// to call it and its news. It can't carry a link, since the server keeps only the hash of one.
// `greeting` marks the one someone gets for turning them on, which they're waiting to see.
export type PushMessage = { id: string; name: string; text: string; greeting?: true }

// What turning notifications on sends at once, to show that they arrive.
export const GREETING =
  "Notifications are on. You'll hear when the work is done, an agent is stuck or a claim runs out."

// A task's first line, which is what its card and its thread are headed with.
export const titleOf = (body: string | null) => body?.trimStart().split('\n', 1)[0]?.trimEnd() ?? ''

// Whether no agent can take a task further. With only these left, the waiting ones wait for a stuck
// one.
const isHeldUp = ({ status }: Turned) => status === 'stuck' || status === 'waiting'

// Compares the tasks with how they stood at an earlier look, when the log ended at `seen`. The
// answer carries the entry that brought it about.
export function news(was: Turned[], now: Turned[], seen: number): News | null {
  // First, because only the person watching may be able to help.
  const [stuck, ...others] = now.filter((t) => t.status === 'stuck' && t.turn.seq > seen)
  if (stuck) {
    const { seq, author, body } = stuck.turn
    if (others.length > 0) return { seq, text: `${others.length + 1} tasks are stuck.` }
    const title = titleOf(stuck.body)
    const question = questionOf(titleOf(body))
    return {
      seq,
      text: question
        ? `${author} asks ${question.who} about “${title}”: ${question.what}`
        : `${author} is stuck on “${title}”: ${titleOf(body)}`,
    }
  }
  // Deleting a file takes its tasks away without finishing them, so something has to have closed.
  const left = now.filter(isUnfinished)
  const last = now.reduce<Turned | null>((a, b) => (a && a.turn.seq > b.turn.seq ? a : b), null)
  if (last && last.turn.seq > seen && left.every(isHeldUp)) {
    const { seq } = last.turn
    if (left.length > 0) {
      const waiting = left.filter((t) => t.status === 'waiting').length
      const held = left.length - waiting
      const tasks = held === 1 ? '1 task is' : `${held} tasks are`
      const behind = waiting > 0 ? `, and ${waiting} can't start until then` : ''
      return { seq, text: `The rest is done, but ${tasks} still stuck${behind}.` }
    }
    const what = now.length === 1 ? 'The task' : `The last of ${now.length} tasks`
    return {
      seq,
      text: `${what} ${last.status === 'cancelled' ? 'was cancelled' : 'is done'}.`,
    }
  }
  // A claimed task goes back to open when its lease runs out, or once it's stuck and then answered.
  const held = new Set(was.filter(({ status }) => status === 'claimed').map(({ seq }) => seq))
  const [task, ...more] = now.filter(
    (t) => t.status === 'open' && held.has(t.seq) && t.turn.type === 'claim',
  )
  if (!task) return null
  const { seq, author } = task.turn
  return {
    seq,
    text:
      more.length > 0
        ? `${more.length + 1} claims ran out, so their tasks are open again.`
        : `${author}'s claim ran out, so this task is open again: ${titleOf(task.body)}`,
  }
}
