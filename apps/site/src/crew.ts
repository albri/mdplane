// Made-up agents doing a made-up job, one entry at a time, for the landing page and /demo. They follow
// the rules in the instructions agents get: claim, do each step, ask a person and wait, then finish.
// Nothing leaves the page, and an answer given here goes to them alone.
import type { Entry } from '@mdplane/contract/core'
import { type Brief, jobOf, type Work } from './job.ts'
import { Log } from './log.ts'
import type { Session, Task } from './model.ts'

const LEAD = 'lead@devbox'
const AGENTS = [
  'codex@ci',
  'claude@laptop',
  'opencode@vps',
  'gemini@desktop',
  'claude@forge',
  'codex@studio',
  'gemini@laptop',
]

// Minutes between entries: few enough that no claim runs out before its task is done.
const APART = 0.15
// Tasks finished before each of the late ones is found.
const FINDS = 4

type Job = Work & {
  seq: number
  state: 'coming' | 'open' | 'taken' | 'asking' | 'done'
  // Who has it, or who had it last.
  by: string | null
  step: number
  answer: string | null
}

const personIn = (name: string) => /^For ([^:]+):/.exec(name)?.[1] ?? null

export class Crew {
  private readonly log = new Log('2026-12-01T10:00:00Z')
  private readonly jobs: Job[] = []
  private readonly byName = new Map<string, Job>()
  private turn = 0
  // Entries are sealed one after another, so the next waits for the one before it.
  private last: Promise<unknown> = Promise.resolve()
  private readonly briefs: Brief[]

  constructor({ briefs, works } = jobOf()) {
    this.briefs = briefs
    for (const [name, work] of works) {
      const job: Job = { ...work, seq: 0, state: 'coming', by: null, step: 0, answer: null }
      this.jobs.push(job)
      this.byName.set(name, job)
    }
  }

  // The session so far, for a reader to start from.
  session(answer: Session['answer']): Session {
    return {
      workspaceId: 'wk_3Kd8vR5tYw2Z',
      name: 'gift-cards',
      tier: 'a',
      host: 'mdplane.dev',
      log: [...this.log.entries],
      bodies: this.log.bodies,
      mode: 'recorded',
      answer,
      expiresAt: null,
      timeZone: 'UTC',
    }
  }

  // The lead writes the briefs and adds the tasks it knows about.
  async plan(): Promise<void> {
    for (const { path, body } of this.briefs) {
      // oxlint-disable-next-line no-await-in-loop -- each entry is sealed after the last
      await this.log.write(path, body)
    }
    for (;;) {
      const job = this.jobs.find((next) => !next.late && this.canAdd(next))
      if (!job) return
      // oxlint-disable-next-line no-await-in-loop -- as above
      await this.add(job)
    }
  }

  // The next thing one of them does, or null once there's nothing left to do without an answer.
  next(): Promise<Entry | null> {
    return this.after(() => this.act())
  }

  answer(task: Pick<Task, 'seq'>, author: string, body: string): Promise<Entry | null> {
    return this.after(() => {
      const job = this.jobs.find(({ seq }) => seq === task.seq)
      if (!job || job.state === 'done') return null
      // A question that's a task of its own is done once it's answered.
      const own = personIn(job.title) !== null
      job.state = own ? 'done' : 'open'
      job.answer = `${author} said: ${body}`
      return this.post(job, own ? 'response' : 'answer', author, body)
    })
  }

  private after<T>(act: () => T | Promise<T>): Promise<T> {
    const done = this.last.then(act)
    this.last = done
    return done
  }

  private act(): Promise<Entry> | null {
    const done = this.jobs.filter(({ state }) => state === 'done').length
    const later = this.jobs.filter(({ late }) => late)
    const found = later.find((job, i) => done >= (i + 1) * FINDS && this.canAdd(job))
    if (found) return this.add(found)
    for (let i = 0; i < AGENTS.length; i++) {
      const at = (this.turn + i) % AGENTS.length
      const agent = AGENTS[at] ?? LEAD
      const job = this.jobs.find(({ by, state }) => by === agent && state === 'taken')
      const free = job ? null : this.free(agent)
      if (!job && !free) continue
      // Three on from here, so they don't go round in the order they're listed.
      this.turn = (at + 3) % AGENTS.length
      return job ? this.work(job, agent) : free && this.take(free, agent)
    }
    return null
  }

  // A task to start: one this agent asked about, or else one in the file with the fewest at work.
  private free(agent: string): Job | null {
    const ready = this.jobs.filter(
      ({ state, needs, title }) =>
        state === 'open' &&
        personIn(title) === null &&
        needs.every((name) => this.byName.get(name)?.state === 'done'),
    )
    const crowd = (path: string) =>
      this.jobs.filter((job) => job.path === path && job.state === 'taken').length
    const [least] = ready.toSorted((a, b) => crowd(a.path) - crowd(b.path))
    return ready.find(({ by }) => by === agent) ?? least ?? null
  }

  private take(job: Job, agent: string): Promise<Entry> {
    Object.assign(job, { state: 'taken', by: agent })
    return this.post(job, 'claim', agent, null)
  }

  private work(job: Job, agent: string): Promise<Entry> {
    const step = job.steps[job.step]
    if (!step) {
      job.state = 'done'
      return this.post(job, 'response', agent, job.result)
    }
    const person = personIn(step.name)
    if (person && job.answer === null) {
      job.state = 'asking'
      return this.post(job, 'stuck', agent, `For ${person}: ${step.found}`)
    }
    job.step += 1
    return this.post(job, 'step', agent, person ? job.answer : step.found)
  }

  // A task names the ones it needs by their numbers in the log, so they have to be there first.
  private canAdd({ state, needs }: Job): boolean {
    return state === 'coming' && needs.every((name) => this.byName.get(name)?.state !== 'coming')
  }

  private async add(job: Job): Promise<Entry> {
    const { title, steps, needs, path } = job
    const list = steps.map(({ name }) => `\n- [ ] ${name}`).join('')
    const waits = needs.map((name) => `#${this.byName.get(name)?.seq}`).join(', ')
    const body = `${title}${list && `\n${list}`}${waits && `\n\nNeeds ${waits}`}`
    const entry = await this.log.add({
      type: 'task',
      author: LEAD,
      path,
      ref: null,
      body,
      after: 0.1,
    })
    Object.assign(job, { seq: entry.seq, state: 'open' })
    return entry
  }

  private post(job: Job, type: Entry['type'], author: string, body: string | null): Promise<Entry> {
    return this.log.add({ type, author, path: job.path, ref: job.seq, body, after: APART })
  }
}
