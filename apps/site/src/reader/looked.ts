// Which tasks have moved on since someone last looked at the page: on an earlier visit, or before
// they went to another tab.
import type { Task } from '../model.ts'

// Going away for less than this isn't long enough to lose your place.
const AWAY = 60_000

export class Looked {
  // What's new came after the first and by the second. What arrives with someone watching isn't new.
  private from: number
  private to: number
  private left: { seq: number; at: number } | null = null
  private readonly opened = new Set<number>()

  // `seen` is the last entry of an earlier visit, or null on a first one, when everything would be.
  constructor(seen: number | null, last: number) {
    this.from = seen ?? last
    this.to = last
  }

  leave(last: number, at: number): void {
    this.left = { seq: last, at }
  }

  back(last: number, at: number): void {
    if (this.left && at - this.left.at >= AWAY) {
      this.from = this.left.seq
      this.to = last
      this.opened.clear()
    }
    this.left = null
  }

  open(task: number): void {
    this.opened.add(task)
  }

  isNew({ seq, latest, turn }: Task): boolean {
    const last = Math.max(latest.seq, turn.seq)
    return last > this.from && last <= this.to && !this.opened.has(seq)
  }
}
