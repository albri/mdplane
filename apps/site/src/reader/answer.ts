// Where someone answers what a task asks. An answer is an entry like any other, so an agent can post
// one for the person it works for, and it shows here the same way.
import { html, nothing, type TemplateResult } from 'lit-html'
import { askedIn, needsAnswer, type Session, type Task } from '../model.ts'
import { plain } from './words.ts'

// What someone called themselves last time.
const NAME = 'mdplane-name'
const savedName = () => {
  try {
    return localStorage.getItem(NAME) ?? ''
  } catch {
    return ''
  }
}
function saveName(name: string): void {
  try {
    localStorage.setItem(NAME, name)
  } catch {
    // Storage is off, so they type it again next time.
  }
}

// A name as the log takes it, which has no spaces or accents.
export const authorOf = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w@.:/+-]+/g, '-')
    .replace(/^[^A-Za-z0-9]+|-+$/g, '')
    .slice(0, 64)

// Questions that "yes" answers. The others need words.
const YES_OR_NO =
  /^(?:(?:please|ok(?:ay)? to) |(?:can|could|may|should|shall|is|are|do|does|did|will|would|has|have)\b.*\?)/i
// One that starts like those can still offer a choice or want a detail, as in "Is it Thursday or Friday?"
// and "Do they expire, and if so, when?". Only the first answer counts, so when in doubt it needs words.
const WANTS_MORE = /\b(?:or|how|what|when|where|which|who|whose|why)\b/i
export const takesYes = (question: string) => YES_OR_NO.test(question) && !WANTS_MORE.test(question)

// Someone else can answer while this one is still being written, or have a link with this name on it.
const problemOf = (error: unknown) => {
  const status = error instanceof Error && 'status' in error ? error.status : null
  if (status === 409) return 'Someone else has answered this.'
  if (status === 422) return 'That name has a link of its own. Open that link, or use another name.'
  return "Couldn't send it. Check your connection and try again."
}

// `asked` is the entry it answers, since a task can ask more than once.
type Draft = { asked: number; text: string; sending: boolean; problem: string }

export class Answers {
  private draft: Draft = { asked: 0, text: '', sending: false, problem: '' }
  private name = savedName()
  private readonly draw: () => void

  constructor(draw: () => void) {
    this.draw = draw
  }

  template(session: Session, task: Task, sent: () => void): TemplateResult | typeof nothing {
    const { answer, mode, person } = session
    if (!needsAnswer(task) || (mode !== 'live' && !answer)) return nothing
    const { asked, question } = askedIn(task)
    if (!answer) {
      return html`<p class="answer">
        This link can only read. Tell your agent the answer, or ask it for a link with your name on
        it.
      </p>`
    }
    if (this.draft.asked !== asked.seq) {
      this.draft = { asked: asked.seq, text: '', sending: false, problem: '' }
    }
    const { draft } = this
    const who = question ? plain(question.who) : ''
    this.name ||= who.charAt(0).toUpperCase() + who.slice(1)
    const yes = draft.text.trim() === '' && question !== null && takesYes(question.what)
    const send = async (event: Event) => {
      event.preventDefault()
      const body = yes ? 'Yes.' : draft.text.trim()
      const author = person ?? authorOf(this.name)
      if (!body || draft.sending) return
      if (!author) {
        draft.problem = 'Say who you are, in letters from A to Z.'
        this.draw()
        return
      }
      if (!person) saveName(this.name)
      Object.assign(draft, { sending: true, problem: '' })
      this.draw()
      try {
        await answer(task, author, body)
        sent()
      } catch (error) {
        draft.sending = false
        draft.problem = problemOf(error)
      }
      this.draw()
    }
    return html`<form class="answer" @submit=${send}>
      <textarea
        rows="2"
        maxlength="16000"
        aria-label="Your answer"
        placeholder=${yes ? 'Or say more' : 'Your answer'}
        .value=${draft.text}
        @input=${({ target }: Event) => {
          if (target instanceof HTMLTextAreaElement) draft.text = target.value
          this.draw()
        }}
      ></textarea>
      ${
        person
          ? html`<p class="signed">From ${person}</p>`
          : html`<label>
              From
              <input
                type="text"
                name="name"
                autocomplete="given-name"
                maxlength="64"
                required
                .value=${this.name}
                @input=${({ target }: Event) => {
                  if (target instanceof HTMLInputElement) this.name = target.value
                }}
              />
            </label>`
      }
      <button type="submit" class="btn" ?disabled=${draft.sending || !(yes || draft.text.trim())}>
        ${draft.sending ? 'Sending…' : yes ? 'Yes' : 'Send answer'}
      </button>
      ${draft.problem ? html`<p role="alert">${draft.problem}</p>` : nothing}
    </form>`
  }
}
