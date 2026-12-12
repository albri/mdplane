import { fade, useT } from '../motion.tsx'
import { c, font } from '../theme.ts'

// The landing page's title (apps/site/src/pages/index.html), which the share card states too.
export const LINE = 'A shared worklog any agent can join with one URL.'
export const ADDRESS = 'mdplane.dev'

// 0–7.2s. The logo comes back to the middle (in Film), then the line and the address under it.
export function Close() {
  const t = useT()
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 578,
        display: 'grid',
        justifyItems: 'center',
        gap: 22,
      }}
    >
      <div
        style={{
          fontFamily: font.sans,
          fontWeight: 650,
          fontSize: 50,
          letterSpacing: '-0.025em',
          color: c.ink,
          opacity: fade(t, 1.9, undefined, 0.6),
        }}
      >
        {LINE}
      </div>
      <div
        style={{
          fontFamily: font.mono,
          fontSize: 32,
          color: c.action,
          opacity: fade(t, 2.4, undefined, 0.6),
        }}
      >
        {ADDRESS}
      </div>
    </div>
  )
}
