import { type Entry, GENESIS } from '@mdplane/contract/core'

export const START = Date.parse('2026-10-28T09:00:00Z')

type Row = [
  minutes: number,
  type: Entry['type'],
  author: string,
  more?: Partial<Pick<Entry, 'ref' | 'body' | 'path'>>,
]

// A log from what differs between its entries. Its hashes are blank, since nothing here reads them.
export const entries = (rows: Row[]): Entry[] =>
  rows.map(([minutes, type, author, more], i) => {
    const isFile = type === 'write' || type === 'delete'
    return {
      seq: i + 1,
      at: new Date(START + minutes * 60_000).toISOString(),
      path: 'queue.md',
      type,
      author,
      ref: null,
      body: isFile ? null : `${type} ${i + 1}`,
      version: type === 'write' ? 1 : null,
      contentHash: type === 'write' ? `hash${i + 1}` : null,
      prev: GENESIS,
      hash: GENESIS,
      ...more,
    }
  })

export const LINK = 'ln_Ne4Jw9Qa2Xt7'
export const LEAD = 'lead@devbox'
export const CODEX = 'codex@ci'
export const CLAUDE = 'claude@laptop'
