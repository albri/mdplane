// How the reader writes numbers and times.
const counter = new Intl.NumberFormat('en-GB')
export const count = (n: number) => counter.format(n)

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// Short enough for a card's corner: now, 5m, 3h, 2d.
export function age(at: string, now: number): string {
  const ms = now - Date.parse(at)
  if (ms < MINUTE) return 'now'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m`
  return ms < DAY ? `${Math.floor(ms / HOUR)}h` : `${Math.floor(ms / DAY)}d`
}

// The same within a sentence.
export function ago(at: string, now: number): string {
  const short = age(at, now)
  return short === 'now' ? 'just now' : `${short} ago`
}
