// One task's thread: where the task is, and everything said about it.
import { html, type TemplateResult } from 'lit-html'
import { heading } from '../dom.ts'
import { lapsed, leaseEndOf, type Model, type Task, titleOf } from '../model.ts'
import { thread as rowsOf } from './feed.ts'
import { messages } from './messages.ts'
import { awaited, ICONS, progress, type Show, STATUS } from './parts.ts'
import type { Scroller } from './scroller.ts'

function standing(task: Task, { time, model }: Show): string {
  const { status, turn } = task
  const until = time(leaseEndOf(task) ?? 0)
  switch (status) {
    case 'claimed':
      return `${turn.author} has it until ${until}`
    case 'waiting':
      return `for ${awaited(task, model)}`
    case 'stuck':
      return `${turn.author} needs help since ${time(turn.at)}`
    case 'done':
      return `finished by ${turn.author} at ${time(turn.at)}`
    case 'cancelled':
      return `by ${turn.author} at ${time(turn.at)}`
    case 'open':
      return lapsed(task) ? `${turn.author}'s claim ran out at ${until}` : 'waiting for an agent'
  }
}

export function threadPanel(
  model: Model,
  task: Task,
  scroller: Scroller,
  show: Show,
  { id, level, close }: { id: string; level: number; close: () => void },
): TemplateResult {
  const comma = task.status === 'cancelled' || task.status === 'waiting' ? ' ' : ', '
  return html`<aside class="thread" tabindex="-1" aria-labelledby=${`${id}-thread`}>
    <div class="thread-head">
      ${heading(level, titleOf(task.body), { id: `${id}-thread` })}
      <button type="button" class="ic" aria-label="Close thread" @click=${close}>
        ${ICONS.close}
      </button>
      <p>
        <b class="status" data-status=${task.status}>${STATUS[task.status]}</b>${comma}${standing(
          task,
          show,
        )}
      </p>
      ${progress(task)}
      <p class="thread-path">${task.path} #${task.seq}</p>
    </div>
    ${messages(rowsOf(model, task), scroller, show, { label: 'Thread', inThread: true })}
  </aside>`
}
