// Five entries of the session as a chain, and what an edit to one of them does to the rest. Every
// hash on screen is worked out from the entries by the contract's own code.
import { interpolateColors } from 'remotion'
import { place, type Size, type Spot } from '../../../apps/site/src/iso.ts'
import { Block, type Camera, Shadow, Sheet } from '../iso.tsx'
import { land, Notes, ramp, Statement, travel, useT } from '../motion.tsx'
import type { FilmSession } from '../session.ts'
import { EDITED } from '../session.ts'
import { Sound } from '../sound.tsx'
import { MONO, SANS } from '../theme.ts'

const SHOWN = [13, 14, 15, 16, 17]
const CUBE: Size = [1.6, 1.6, 1.6]
const STEP = 2.25
const CAMERA: Camera = { x: 445, y: 890, scale: 2.85, tilt: 1 }

const BUILT = 75
const EDIT = 78
// Each entry is checked in turn after the edit.
const checked = (seq: number) => EDIT + 1.4 + (seq - EDITED) * 0.8
const EXIT = 82.4
const lands = (i: number) => BUILT + i * 0.28

// Text on a block's front, whose top runs along x.
const front = (at: Spot) => {
  const [x, y] = place(at)
  return `matrix(${Math.sqrt(3) / 2} -0.5 0 1 ${x} ${y})`
}

const RED = '#ff8f8f'

export function History({ session }: { session: FilmSession }) {
  const t = useT()
  return (
    <div className="on-band">
      <Sheet camera={CAMERA} style={{ opacity: 1 - ramp(t, EXIT, 0.5, travel) }}>
        {SHOWN.map((seq, i) => ({ seq, i }))
          .toReversed()
          .map(({ seq, i }) => {
            const entry = session.log[seq - 1]
            const x = i * STEP
            // The edited entry turns red as it's changed; the ones after it come apart when checked.
            const edited = seq === EDITED ? ramp(t, EDIT, 0.4) : 0
            const broken = seq > EDITED ? ramp(t, checked(seq), 0.4) : 0
            const rehashed = seq >= EDITED ? ramp(t, checked(seq), 0.3) : 0
            const ink = broken > 0 ? interpolateColors(broken, [0, 1], ['#ffffff', RED]) : '#ffffff'
            const hash = rehashed > 0.5 ? session.rehashed[seq] : entry?.hash
            return (
              <g key={seq} style={land(t, lands(i))}>
                <Shadow at={[x, 0]} size={CUBE} k={1 - broken} />
                <g opacity={1 - broken}>
                  <Block
                    at={[x, 0]}
                    size={CUBE}
                    kind="blue"
                    face={interpolateColors(edited, [0, 1], ['#3d66f7', '#d5382b'])}
                  />
                </g>
                {broken > 0 ? (
                  <g opacity={broken}>
                    <Block at={[x, 0]} size={CUBE} kind="broken" />
                  </g>
                ) : null}
                <text
                  transform={front([x + 0.16, 1.6, 0.98])}
                  fill={ink}
                  style={{ fontFamily: SANS, fontWeight: 650, fontSize: 19 }}
                >
                  #{seq}
                </text>
                <text
                  transform={front([x + 0.16, 1.6, 0.45])}
                  fill={ink}
                  style={{ fontFamily: MONO, fontSize: 11.5 }}
                >
                  {hash?.slice(0, 7)}
                </text>
              </g>
            )
          })}
      </Sheet>
      {SHOWN.map((seq, i) => (
        <Sound key={seq} name={`entry-${i}`} at={lands(i) + 0.16} />
      ))}
      <Sound name={`broken-${SHOWN.indexOf(EDITED)}`} at={EDIT} />
      {SHOWN.map((seq, i) =>
        seq > EDITED ? <Sound key={seq} name={`broken-${i}`} at={checked(seq)} /> : null,
      )}
      <Statement
        text={'Changing an old entry\nchanges every hash after it.'}
        at={73.6}
        exit={EXIT}
      />
      <Notes
        lines={[
          [EDIT, `Entry #${EDITED} now says Node 20, not Node 22`],
          [checked(EDITED), `So #${EDITED} gets a new hash, and so does every entry after it`],
          [EXIT, ''],
        ]}
      />
    </div>
  )
}
