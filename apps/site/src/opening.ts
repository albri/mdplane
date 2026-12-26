// A workspace before its whole log is here: what the server says matters now, as a model with the same
// rules. The messages go back only as far as nothing is left out.
import type { Entry, Now } from '@mdplane/contract/core'
import { Model } from './model.ts'

export class Opening extends Model {
  override readonly partial = true

  constructor({ authors, entries, finished, from }: Now) {
    super([], { live: true })
    // First in the order they arrived, which their colours follow, and again after the entries that
    // are here, since those may not have anyone's last.
    for (const heard of authors) this.heard(heard)
    const cut = finished.map(({ body, ...entry }): Entry => ({
      ...entry,
      // Whoever opens it before the rest has come is told that there's more.
      body:
        entry.type === 'task'
          ? body.split('\n').toSpliced(1, 0, 'Loading the rest…').join('\n')
          : body,
      version: null,
      contentHash: null,
      prev: '',
      hash: '',
    }))
    for (const entry of [...entries, ...cut].toSorted((a, b) => a.seq - b.seq)) {
      this.add(entry)
      if (entry.seq <= from) this.entries.pop()
    }
    for (const heard of authors) this.heard(heard)
  }
}
