// Checks a session's hash chain in the browser as its log grows. A live workspace's chain is also
// compared with the head this browser checked last time, since a chain alone only shows that it
// matches itself.
import { GENESIS, verifyChain } from '@mdplane/contract/core'
import { departure, recall, remember } from '../heads.ts'
import type { Session } from '../model.ts'

export type Verdict =
  | { state: 'checking' | 'unsupported' }
  | { state: 'ok'; head: string }
  | { state: 'broken'; at: number }
  // The chain matches itself but no longer leads to a head this browser checked before.
  | { state: 'changed'; at: number }

// Entries checked at a time. On a phone, 500 take about 20 ms.
const SLICE = 500

// Resolves once the next frame has been drawn.
const afterPaint = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => window.setTimeout(resolve)))

export class HistoryCheck {
  verdict: Verdict = { state: 'checking' }
  // The last entry this browser had checked when the session opened.
  readonly seen: number | null
  private readonly session: Session
  private readonly changed: () => void
  // How much of the log has been checked, so new entries can be checked on their own.
  private count = 0
  private head = GENESIS
  private running: Promise<void> | null = null

  constructor(session: Session, changed: () => void) {
    this.session = session
    this.changed = changed
    this.seen = session.mode === 'live' ? (recall(session.workspaceId)?.seq ?? null) : null
  }

  // Checks whatever has arrived since the last check. A check under way takes in new entries.
  run(): Promise<void> {
    this.running ??= this.check().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async check(): Promise<void> {
    const { log, opening } = this.session
    // There's nothing to say about a history that isn't all here.
    if (opening) return
    if (!globalThis.crypto?.subtle) return this.settle({ state: 'unsupported' })
    // Nothing after a break can be vouched for.
    if (this.verdict.state === 'broken') return
    // A slice at a time, each after a frame has been drawn, so checking a long log neither holds
    // up the first frame nor blocks input for long.
    while (this.count < log.length) {
      // oxlint-disable-next-line no-await-in-loop -- the point is to let the page run in between
      await afterPaint()
      const items = log.slice(this.count, this.count + SLICE)
      // oxlint-disable-next-line no-await-in-loop -- each slice starts from the last one's head
      const result = await verifyChain(items, this.head)
      if (!result.ok) return this.settle({ state: 'broken', at: result.brokenAt })
      this.count += items.length
      this.head = result.head
    }
    this.settle(this.compare())
  }

  // The head kept from the last visit moves on only while the history still leads to it. Once the
  // two part, the warning stays.
  private compare(): Verdict {
    const { log, mode, workspaceId } = this.session
    const last = log.at(-1)
    if (mode === 'live' && last) {
      const at =
        this.verdict.state === 'changed' ? this.verdict.at : departure(log, recall(workspaceId))
      if (at !== null) return { state: 'changed', at }
      remember(workspaceId, { seq: last.seq, hash: last.hash })
    }
    return { state: 'ok', head: this.head }
  }

  private settle(verdict: Verdict): void {
    this.verdict = verdict
    this.changed()
  }
}
