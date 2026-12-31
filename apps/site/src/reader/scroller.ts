// A panel of messages that opens at the newest, stays there as more arrive, and draws only the rows
// around what's on screen. More are drawn as you scroll towards either end of those, so a log of
// 10,000 entries costs no more than a short one.
import { type Row, showsEntry } from './feed.ts'
import type { Box } from './page-box.ts'

const PAGE = 80
const MOST = 240
// How close to the end of the drawn rows a scroll gets before more are drawn.
const NEAR = 600
// How close to the bottom counts as being there.
const AT_END = 40

export class Scroller {
  // Whether the panel stays at the newest row as more arrive.
  following = true
  private box: Box | undefined
  private from = 0
  private to = 0
  private count = 0
  // How many rows there were when the panel stopped following.
  private left = 0
  // Whether something on screen is about to open where it is.
  private held = false
  // The first row on screen, which stays noted while the panel isn't there.
  private anchor: { seq: string | undefined; top: number } | null = null
  // The entry to open at next, by its number.
  private sought: number | null = null
  private readonly draw: () => void

  constructor(draw: () => void) {
    this.draw = draw
  }

  // Rows that arrived since the panel stopped following.
  get missed(): number {
    return this.following ? 0 : this.count - this.left
  }

  // Back to the newest row, as when what the panel lists has changed.
  reset(): void {
    this.following = true
    this.held = false
    this.sought = null
  }

  // Opens at an entry instead of the newest one. Call after any reset.
  seek(seq: number): void {
    this.sought = seq
  }

  // Call before a row opens to more of its text, so the panel stays on it and not at its end.
  hold(): void {
    if (!this.following) return
    this.following = false
    this.left = this.count
    this.held = true
  }

  // Call with how many more rows come in above, so the panel stays on the ones it shows.
  grow(above: number): void {
    this.from += above
    this.to += above
    this.left += above
  }

  visible(rows: Row[]): Row[] {
    this.count = rows.length
    const { sought } = this
    const at = sought === null ? -1 : rows.findIndex((row) => showsEntry(row, sought))
    if (at !== -1) {
      this.following = false
      this.left = this.count
      this.from = Math.max(0, at - PAGE / 2)
      this.to = Math.min(this.count, this.from + PAGE)
    }
    if (this.following) {
      this.to = rows.length
      this.from = Math.max(0, this.to - PAGE)
    }
    return rows.slice(this.from, this.to)
  }

  // Call before drawing: notes where the first row on screen is, so rows drawn above it don't move
  // it. Safari has no scroll anchoring of its own.
  measure(): void {
    const { box } = this
    if (this.following) this.anchor = null
    if (!box || this.following) return
    const { top } = box.getBoundingClientRect()
    const row = [...box.querySelectorAll<HTMLElement>('.rows > [data-seq]')].find(
      (li) => li.getBoundingClientRect().bottom > top,
    )
    if (row) this.anchor = { seq: row.dataset.seq, top: row.getBoundingClientRect().top }
  }

  // Call after drawing, with what scrolls the panel if it's there.
  settle(box: Box | undefined): void {
    this.box = box
    if (!box) return
    const { anchor } = this
    const rowOf = (seq: string | number | null | undefined) =>
      box.querySelector(`[data-seq="${seq}"]`)
    const row = rowOf(this.sought)
    const was = anchor && rowOf(anchor.seq)
    this.sought = null
    if (row) {
      const area = box.getBoundingClientRect()
      const at = row.getBoundingClientRect()
      // A little way down, so what led up to it shows too. When a little more would show all of it, only
      // that, so what's at the top isn't cut for nothing.
      const [over, some] = [at.bottom - area.bottom, area.height / 4]
      box.scrollTop +=
        at.top < area.top || over > some ? at.top - area.top - some : Math.max(0, over)
      this.onScroll()
    } else if (this.following) box.scrollTop = box.scrollHeight
    else if (was) box.scrollTop += was.getBoundingClientRect().top - anchor.top
    // It may still be at the newest row, and then it follows again.
    if (this.held) {
      this.held = false
      this.onScroll()
    }
  }

  readonly onScroll = (): void => {
    const { box } = this
    if (!box) return
    const below = box.scrollHeight - box.scrollTop - box.clientHeight
    const was = this.following
    this.following = this.to >= this.count && below < AT_END
    if (was && !this.following) this.left = this.count
    if (box.scrollTop < NEAR && this.from > 0) {
      this.from = Math.max(0, this.from - PAGE)
      this.to = Math.min(this.to, this.from + MOST)
    } else if (below < NEAR && this.to < this.count) {
      this.to = Math.min(this.count, this.to + PAGE)
      this.from = Math.max(this.from, this.to - MOST)
    } else if (was === this.following) return
    this.draw()
  }
}
