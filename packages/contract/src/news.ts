// What is worth calling someone back for. The server uses this for push notifications and the
// reader for the ones a page makes itself, so both say the same thing.
import type { Entry, TaskView } from './generated/types.gen.ts'

// A task with the entry that put it where it is: the one that added it, the claim that took it, or
// the response or cancel that closed it.
export type Turned = Pick<TaskView, 'seq' | 'status' | 'body'> & {
  turn: Pick<Entry, 'seq' | 'author'>
}
export type News = { seq: number; text: string }

// What a push message carries, encrypted, to the reader's service worker: the workspace's ID, what
// to call it and its news. It can't carry a link, since the server keeps only the hash of one.
export type PushMessage = { id: string; name: string; text: string }

// A task's first line, which is what its card and its thread are headed with.
export const titleOf = (body: string | null) => body?.trimStart().split('\n', 1)[0]?.trimEnd() ?? ''

const waiting = ({ status }: Turned) => status === 'open' || status === 'claimed'

// Compares the tasks with how they stood at an earlier look, when the log ended at `seen`. The
// answer carries the entry that brought it about.
export function news(was: Turned[], now: Turned[], seen: number): News | null {
  // Deleting a file takes its tasks away without finishing them, so something has to have closed.
  const last = now.reduce<Turned | null>((a, b) => (a && a.turn.seq > b.turn.seq ? a : b), null)
  if (last && last.turn.seq > seen && !now.some(waiting)) {
    const what = now.length === 1 ? 'The task' : `The last of ${now.length} tasks`
    return {
      seq: last.turn.seq,
      text: `${what} ${last.status === 'cancelled' ? 'was cancelled' : 'is done'}.`,
    }
  }
  // A claimed task goes back to open only when its lease runs out.
  const held = new Set(was.filter(({ status }) => status === 'claimed').map(({ seq }) => seq))
  const [task, ...more] = now.filter(({ seq, status }) => status === 'open' && held.has(seq))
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
