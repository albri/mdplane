// The site's sample session, with real hashes from the contract. The sample is sealed on the day it
// runs, so the film seals it again on a fixed day, to show the same hashes in every render.
import { type Entry, GENESIS, hashEntry } from '@mdplane/contract/core'
import { type Sample, sampleSession } from '../../apps/site/src/sample.ts'

const DAY = '2026-10-28'

// The entry the film edits, and the edit.
export const EDITED = 15
const EDIT = ['Node 22', 'Node 20'] as const

// `rehashed` is what the hashes from the edited entry onward would have to be after the edit.
export type FilmSession = Sample & { rehashed: Record<number, string> }

async function seal(entries: Entry[]): Promise<Entry[]> {
  const sealed: Entry[] = []
  let prev = GENESIS
  for (const entry of entries) {
    // oxlint-disable-next-line no-await-in-loop -- each hash needs the previous one
    const hash = await hashEntry(prev, entry)
    sealed.push({ ...entry, prev, hash })
    prev = hash
  }
  return sealed
}

export async function filmSession(): Promise<FilmSession> {
  const sample = await sampleSession()
  const log = await seal(sample.log.map((e) => ({ ...e, at: DAY + e.at.slice(10) })))
  const edited = await seal(
    log.map((e) => (e.seq === EDITED ? { ...e, body: (e.body ?? '').replace(...EDIT) } : e)),
  )
  return {
    ...sample,
    log,
    rehashed: Object.fromEntries(edited.slice(EDITED - 1).map((e) => [e.seq, e.hash])),
  }
}
