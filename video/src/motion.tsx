// The film's motion vocabulary. Time is in seconds, so every scene reads like its storyboard row.
import type { CSSProperties } from 'react'
import { Easing, interpolate, useCurrentFrame } from 'remotion'
import { FPS, MONO, SANS, X } from './theme.ts'

export const useT = () => useCurrentFrame() / FPS

// Arrivals use the site's own ease; things that travel between places use a symmetric one.
export const arrive = Easing.bezier(0.2, 0.7, 0.1, 1)
export const travel = Easing.bezier(0.65, 0, 0.35, 1)

// 0 → 1 between `start` and `start + dur` seconds. Something that never starts stays at 0.
export const ramp = (t: number, start: number, dur = 0.5, easing = arrive) =>
  start === Infinity
    ? 0
    : interpolate(t, [start, start + dur], [0, 1], {
        easing,
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })

export const mix = (a: number, b: number, k: number) => a + (b - a) * k

// In at `at`, and out again at `exit`.
export const fade = (t: number, at: number, exit = Infinity, dur = 0.4) =>
  ramp(t, at, dur) * (1 - ramp(t, exit, 0.35, travel))

// A block's arrival, as on the site: it drops into place. It leaves the way it came.
export function land(t: number, at: number, exit = Infinity): CSSProperties {
  const k = ramp(t, at, 0.6) * (1 - ramp(t, exit, 0.45, travel))
  return { opacity: Math.min(1, k * 2), transform: `translateY(${(1 - k) * -110}px)` }
}

// A mask line that its content rises into and leaves upwards from.
const mask: CSSProperties = {
  display: 'inline-block',
  overflow: 'hidden',
  verticalAlign: 'top',
  paddingBottom: '0.14em',
  marginBottom: '-0.14em',
  marginRight: '0.24em',
}

// A statement, word by word. Each line of `text` is a line on screen.
export function Statement({
  text,
  at,
  exit,
  size = 60,
  top = 84,
}: {
  text: string
  at: number
  exit: number
  size?: number
  top?: number
}) {
  const t = useT()
  if (t < at || t > exit + 1) return null
  let i = 0
  return (
    <div
      style={{
        position: 'absolute',
        left: X,
        top,
        fontFamily: SANS,
        fontWeight: 650,
        fontSize: size,
        lineHeight: 1.12,
        letterSpacing: '-0.032em',
        color: '#ffffff',
        whiteSpace: 'nowrap',
      }}
    >
      {text.split('\n').map((line) => (
        <div key={line}>
          {line.split(' ').map((word) => {
            const n = i++
            const y = 1 - ramp(t, at + n * 0.055, 0.6) - ramp(t, exit + n * 0.015, 0.35, travel)
            return (
              <span key={n} style={mask}>
                <span style={{ display: 'inline-block', transform: `translateY(${y * 112}%)` }}>
                  {word}
                </span>
              </span>
            )
          })}
        </div>
      ))}
    </div>
  )
}

// The line under a statement: what the log or a link says about what's happening. One at a time.
export function Notes({
  lines,
  top = 246,
}: {
  lines: Array<[at: number, text: string]>
  top?: number
}) {
  const t = useT()
  return lines.map(([at, text], i) => {
    const exit = lines[i + 1]?.[0] ?? Infinity
    if (t < at || t > exit) return null
    return (
      <div
        key={at}
        style={{
          position: 'absolute',
          left: X,
          top,
          fontFamily: MONO,
          fontSize: 28,
          lineHeight: 1.4,
          color: '#dde5ff',
          whiteSpace: 'pre',
          opacity: ramp(t, at, 0.3) * (1 - ramp(t, exit - 0.2, 0.2, travel)),
        }}
      >
        {text}
      </div>
    )
  })
}
