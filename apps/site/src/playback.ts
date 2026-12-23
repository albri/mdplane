// Plays the made-up agents' session as though it were happening. They carry on until all that's left
// waits for a person, and again once someone answers.
import type { Entry } from '@mdplane/contract/core'
import { Crew } from './crew.ts'
import { motionOK } from './dom.ts'
import type { Session } from './model.ts'

// How long to look at each kind of entry before the next. What's written is there to be read.
const BEAT = 850
const LOOK: Partial<Record<Entry['type'], number>> = {
  task: 1100,
  stuck: 2400,
  answer: 1300,
  response: 1300,
}

export type PlaybackState = 'playing' | 'paused' | 'ended'

export type Audience = {
  load: (session: Session) => void
  append: (entry: Entry) => void
}

export class Playback {
  state: PlaybackState = 'paused'
  private crew = new Crew()
  private timer: number | undefined
  private readonly audience: Audience[]
  private readonly changed: (state: PlaybackState) => void

  constructor(audience: Audience[], changed: (state: PlaybackState) => void = () => undefined) {
    this.audience = audience
    this.changed = changed
  }

  // Plans the job afresh and does this much of it before anyone looks. With less motion asked for,
  // that's all of it that can be done without an answer.
  async start(ahead: number): Promise<void> {
    window.clearTimeout(this.timer)
    const crew = new Crew()
    this.crew = crew
    await crew.plan()
    // oxlint-disable-next-line no-await-in-loop -- one entry follows another
    for (let i = 0; motionOK() ? i < ahead : true; i++) if (!(await crew.next())) break
    const session = crew.session(async (task, author, body) => {
      this.hear(await crew.answer(task, author, body))
      await this.resume()
    })
    for (const one of this.audience) one.load(session)
    this.set(motionOK() ? 'paused' : 'ended')
  }

  play(): void {
    if (this.state !== 'paused') return
    this.set('playing')
    this.wait(BEAT)
  }

  pause(): void {
    window.clearTimeout(this.timer)
    if (this.state === 'playing') this.set('paused')
  }

  private async resume(): Promise<void> {
    if (this.state !== 'ended') return
    if (motionOK()) {
      this.set('paused')
      this.play()
      return
    }
    // oxlint-disable-next-line no-await-in-loop -- one entry follows another
    for (let next = await this.crew.next(); next; next = await this.crew.next()) this.hear(next)
  }

  private wait(ms: number): void {
    this.timer = window.setTimeout(() => void this.next(), ms)
  }

  private async next(): Promise<void> {
    const { crew } = this
    const entry = await crew.next()
    // Someone may have started it again meanwhile.
    if (crew !== this.crew) return
    this.hear(entry)
    if (!entry) this.set('ended')
    else if (this.state === 'playing') this.wait(LOOK[entry.type] ?? BEAT)
  }

  private hear(entry: Entry | null): void {
    if (entry) for (const one of this.audience) one.append(entry)
  }

  private set(state: PlaybackState): void {
    this.state = state
    this.changed(state)
  }
}
