// Whoever likes the board or the list better gets it next time too.
import type { View } from './reader.ts'

const KEY = 'mdplane-layout'
const LAYOUTS = ['overview', 'board', 'list'] as const

export function layout(): View {
  try {
    const kept = localStorage.getItem(KEY)
    return LAYOUTS.find((view) => view === kept) ?? 'overview'
  } catch {
    return 'overview'
  }
}

export function keepLayout(view: View): void {
  if (view === 'messages' || view === 'brief') return
  try {
    localStorage.setItem(KEY, view)
  } catch {
    // Storage is off, so it's only for this visit.
  }
}
