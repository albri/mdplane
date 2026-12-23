// A log made in the page, sealed with the contract's own hash function, so the reader checks real
// hashes in the real format.
import { type Entry, type EntryContent, GENESIS, hashEntry, sha256 } from '@mdplane/contract/core'

// Who wrote a file: the link it was written with, as a real log has it.
const WRITER = 'ln_Ne4Jw9Qa2Xt7'

type Said = Pick<Entry, 'type' | 'author' | 'path' | 'ref' | 'body'>

export class Log {
  readonly entries: Entry[] = []
  readonly bodies = new Map<string, string>()
  private readonly versions = new Map<string, number>()
  // Milliseconds since 1970, moved on by each entry.
  private clock: number

  constructor(start: string | Date) {
    this.clock = new Date(start).getTime()
  }

  // `after` is how many minutes it comes after the one before it.
  add({ after, ...said }: Said & { after: number }): Promise<Entry> {
    this.clock += after * 60_000
    return this.seal({ ...said, version: null, contentHash: null })
  }

  async write(path: string, body: string, after = 0): Promise<Entry> {
    this.clock += after * 60_000
    const contentHash = await sha256(body)
    this.bodies.set(contentHash, body)
    const version = (this.versions.get(path) ?? 0) + 1
    this.versions.set(path, version)
    const file = { type: 'write', author: WRITER, path, ref: null, body: null } as const
    return this.seal({ ...file, version, contentHash })
  }

  private async seal(content: Omit<EntryContent, 'seq' | 'at'>): Promise<Entry> {
    const prev = this.entries.at(-1)?.hash ?? GENESIS
    const at = new Date(this.clock).toISOString()
    const sealed = { ...content, seq: this.entries.length + 1, at }
    const entry = { ...sealed, prev, hash: await hashEntry(prev, sealed) }
    this.entries.push(entry)
    return entry
  }
}
