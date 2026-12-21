// Plays the sample session into a reader as though it were happening: each entry arrives once
// there's been time to read the one before it.
import type { Entry } from '@mdplane/contract/core'
import type { Reader } from './reader/reader.ts'
import type { Sample } from './sample.ts'

// A beat, then time for the entry's words.
const readingTime = (entry: Entry | undefined) =>
  Math.min(5000, Math.max(2200, 1400 + (entry?.body?.length ?? 0) * 30))

export type PlaybackState = 'playing' | 'paused' | 'ended'

export class Playback {
  state: PlaybackState = 'paused'
  private at = 0
  private timer: number | undefined
  private readonly reader: Reader
  private readonly sample: Sample
  private readonly changed: (state: PlaybackState) => void
  private readonly played: (entry: Entry) => void

  constructor(
    reader: Reader,
    sample: Sample,
    on: { changed: (state: PlaybackState) => void; played: (entry: Entry) => void },
  ) {
    this.reader = reader
    this.sample = sample
    this.changed = on.changed
    this.played = on.played
  }

  // Shows the session as it was at one of its entries, ready to play from there.
  load(at: number): void {
    window.clearTimeout(this.timer)
    this.at = at
    this.reader.load({ ...this.sample, log: this.sample.log.slice(0, at) })
    this.set(at < this.sample.log.length ? 'paused' : 'ended')
  }

  play(): void {
    if (this.state !== 'paused') return
    this.set('playing')
    this.wait()
  }

  pause(): void {
    window.clearTimeout(this.timer)
    if (this.state === 'playing') this.set('paused')
  }

  private wait(): void {
    this.timer = window.setTimeout(() => this.next(), readingTime(this.sample.log[this.at - 1]))
  }

  private next(): void {
    const entry = this.sample.log[this.at]
    if (entry) {
      this.reader.append(entry)
      this.played(entry)
    }
    this.at += 1
    if (this.at < this.sample.log.length) this.wait()
    else this.set('ended')
  }

  private set(state: PlaybackState): void {
    this.state = state
    this.changed(state)
  }
}
