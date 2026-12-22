import { useEffect, useState } from 'react'
import { AbsoluteFill, continueRender, delayRender, interpolateColors } from 'remotion'
import { Grid } from './iso.tsx'
import { fade, ramp, travel, useT } from './motion.tsx'
import { Board } from './scenes/board.tsx'
import { History } from './scenes/history.tsx'
import { cameraAt, World } from './scenes/world.tsx'
import { type FilmSession, filmSession } from './session.ts'
import { BLUE, DEEP, MONO, SANS } from './theme.ts'

export const DURATION = 91

// The landing page's title (apps/site/src/pages/index.html), which the share card states too.
export const TITLE = 'A shared worklog any agent can join with one URL'
export const ADDRESS = 'mdplane.dev'

function Close() {
  const t = useT()
  return (
    <div
      style={{
        position: 'absolute',
        inset: '690px 0 auto',
        display: 'grid',
        justifyItems: 'center',
        gap: 20,
        lineHeight: 1.3,
        color: '#ffffff',
      }}
    >
      <div
        style={{
          fontFamily: SANS,
          fontWeight: 600,
          fontSize: 46,
          letterSpacing: '-0.025em',
          opacity: fade(t, 86.2, undefined, 0.6),
        }}
      >
        {TITLE}
      </div>
      <div style={{ fontFamily: MONO, fontSize: 32, opacity: fade(t, 86.9, undefined, 0.6) }}>
        {ADDRESS}
      </div>
    </div>
  )
}

// The session, sealed once for each page that renders the film.
function useSession(): FilmSession | null {
  const [session, setSession] = useState<FilmSession | null>(null)
  const [handle] = useState(() => delayRender('Sealing the session'))
  useEffect(() => {
    void filmSession().then((sealed) => {
      setSession(sealed)
      continueRender(handle)
    })
  }, [handle])
  return session
}

// The scenes keep the film's own time, which storyboard.md lists.
export function Film() {
  const t = useT()
  const session = useSession()
  // The ground goes dark for the history, as it does under the hood on the landing page.
  const deep = ramp(t, 73, 0.7, travel) - ramp(t, 82.5, 0.7, travel)
  return (
    <AbsoluteFill style={{ background: interpolateColors(deep, [0, 1], [BLUE, DEEP]) }}>
      <Grid camera={cameraAt(t)} />
      <World />
      {session && t > 45 && t < 73.4 ? <Board session={session} /> : null}
      {session && t > 73.4 && t < 83 ? <History session={session} /> : null}
      <Close />
    </AbsoluteFill>
  )
}
