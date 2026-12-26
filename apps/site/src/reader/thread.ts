// One task's thread: where the task is, and everything said about it.
import { ranOut } from '@mdplane/contract/core'
import { html, type TemplateResult } from 'lit-html'
import { heading } from '../dom.ts'
import { answered, lapsed, type Model, type Task } from '../model.ts'
import { stack } from './blocks.ts'
import { thread as rowsOf } from './feed.ts'
import { messages } from './messages.ts'
import { awaited, ICONS, progress, type Show, STATUS, tags } from './parts.ts'
import type { Scroller } from './scroller.ts'
import { stackOf } from './stack.ts'
import { titleIn } from './words.ts'

function standing(task: Task, { time, model }: Show): string {
  const { status, turn } = task
  const name = model.shortName(model.lapses.get(turn.seq) ?? turn.author)
  switch (status) {
    case 'claimed':
      return `${name} has had it since ${time(turn.at)}`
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
      if (!lapsed(task)) return 'waiting for an agent'
      return `${ranOut(turn) ? `${name}'s claim ran out` : `freed by ${name}`} at ${time(turn.at)}`
  }
}

type ThreadOptions = {
  id: string
  level: number
  answer: unknown
  // The way to the next task, if there is one.
  next: unknown
  close: () => void
}

export function threadPanel(
  model: Model,
  task: Task,
  scroller: Scroller,
  show: Show,
  { id, level, answer, next, close }: ThreadOptions,
): TemplateResult {
  const comma = task.status === 'cancelled' || task.status === 'waiting' ? ' ' : ', '
  const title = titleIn(task.body)
  return html`<aside class="thread" tabindex="-1" aria-labelledby=${`${id}-thread`}>
    <p class="thread-name" aria-hidden="true">${title}</p>
    <div class="thread-tools">
      ${next}
      <button type="button" class="ic" aria-label="Close thread" @click=${close}>
        ${ICONS.close}
      </button>
    </div>
    <div class="thread-head">
      ${stack(stackOf(task, model), task.holder === null ? null : model.orderOf(task.holder))}
      ${heading(level, title, { id: `${id}-thread` })}
      <p>
        <b class="status" data-status=${task.status}>${STATUS[task.status]}</b>${comma}${standing(
          task,
          show,
        )}
      </p>
      ${tags(task)} ${progress(task)}
      <p class="thread-path">${task.path} #${task.seq}</p>
    </div>
    ${messages(rowsOf(model, task), scroller, show, { label: 'Thread', inThread: true })} ${answer}
  </aside>`
}
