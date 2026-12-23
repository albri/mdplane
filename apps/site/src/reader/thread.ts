// One task's thread: where the task is, and everything said about it.
import { html, type TemplateResult } from 'lit-html'
import { heading } from '../dom.ts'
import { answered, lapsed, leaseEndOf, type Model, type Task } from '../model.ts'
import { stack } from './blocks.ts'
import { thread as rowsOf } from './feed.ts'
import { messages } from './messages.ts'
import { awaited, ICONS, progress, type Show, STATUS } from './parts.ts'
import type { Scroller } from './scroller.ts'
import { stackOf } from './stack.ts'
import { titleIn } from './words.ts'

function standing(task: Task, { time, model }: Show): string {
  const { status, turn } = task
  const name = model.shortName(turn.author)
  const until = time(leaseEndOf(task) ?? 0)
  switch (status) {
    case 'claimed':
      return `${name} has it until ${until}`
    case 'waiting':
      return `for ${awaited(task)}`
    case 'stuck':
      return `${name} needs help since ${time(turn.at)}`
    case 'done':
      return `finished by ${name} at ${time(turn.at)}`
    case 'cancelled':
      return `by ${name} at ${time(turn.at)}`
    case 'open':
      if (answered(task)) return `${name} answered at ${time(turn.at)}`
      return lapsed(task) ? `${name}'s claim ran out at ${until}` : 'waiting for an agent'
  }
}

export function threadPanel(
  model: Model,
  task: Task,
  scroller: Scroller,
  show: Show,
  { id, level, answer, close }: { id: string; level: number; answer: unknown; close: () => void },
): TemplateResult {
  const comma = task.status === 'cancelled' || task.status === 'waiting' ? ' ' : ', '
  return html`<aside class="thread" tabindex="-1" aria-labelledby=${`${id}-thread`}>
    <div class="thread-head">
      ${stack(stackOf(task, model), task.holder === null ? null : model.orderOf(task.holder))}
      ${heading(level, titleIn(task.body), { id: `${id}-thread` })}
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
    ${messages(rowsOf(model, task), scroller, show, { label: 'Thread', inThread: true })} ${answer}
  </aside>`
}
