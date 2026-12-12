import { AbsoluteFill, Composition, Sequence, Still } from 'remotion'
import { AT, DURATION, Film, type FilmProps } from './Film.tsx'
import { Mark, STEPS } from './route.tsx'
import { ADDRESS, LINE } from './scenes/close.tsx'
import { filmSession } from './session.ts'
import { c, font, FPS, H, W, X } from './theme.ts'

const defaultProps: FilmProps = {
  session: { workspaceId: '', entries: [], brief: '', bodies: {}, rehashed: {} },
}
const calculateMetadata = async () => ({ props: { session: await filmSession() } })

const LENGTH = `${Math.floor(DURATION / 60)}:${String(Math.floor(DURATION % 60)).padStart(2, '0')}`

// The README's poster: one frame of the film, with a play button where the route will dock.
function Poster(props: FilmProps) {
  return (
    <>
      <Sequence from={-Math.round((AT.route + 5.5) * FPS)}>
        <Film {...props} />
      </Sequence>
      <div
        style={{
          position: 'absolute',
          right: X,
          top: 1000 - 44,
          display: 'flex',
          alignItems: 'center',
          gap: 22,
          fontFamily: font.mono,
          fontSize: 30,
          color: c.ink2,
        }}
      >
        {LENGTH}
        <div
          style={{
            width: 88,
            height: 88,
            borderRadius: '50%',
            background: c.action,
            display: 'grid',
            placeItems: 'center',
          }}
        >
          <div
            style={{
              marginLeft: 7,
              borderTop: '19px solid transparent',
              borderBottom: '19px solid transparent',
              borderLeft: `30px solid ${c.page}`,
            }}
          />
        </div>
      </div>
    </>
  )
}

// The site's share card, the picture a link preview shows. The author's other projects have cards
// on the same frame, and the cards are shown side by side, so the positions here are the frame's
// and not the film's: the logo at the top left, the statement under it, a figure in a box on the
// right, and a caption and an address on one baseline along the bottom. It is laid out at its real
// size, so the frame's numbers appear as they are, and scaled up to the film's width, which the
// `card` script scales back down.
const CARD = { w: 1200, h: 630, left: 74, right: 1128 }
const CARD_H = Math.round((W * CARD.h) / CARD.w)
const FIGURE = { x: 640, y: 92, h: 384 }

// The header's logo (`.brand` in the site's chrome.css) has a 22px mark. The frame gives it 42.
const BRAND = 42 / 22

// The route from "How it works", standing up so that it fits the figure's box.
const STOP = 45
const RING = 3
const ROW = 92
const ROUTE_H = ROW * (STEPS.length - 1) + STOP

function Card() {
  return (
    <AbsoluteFill style={{ background: c.page }}>
      <div
        style={{
          position: 'absolute',
          width: CARD.w,
          height: CARD.h,
          transform: `scale(${W / CARD.w})`,
          transformOrigin: '0 0',
          fontFamily: font.sans,
          color: c.ink,
        }}
      >
        <div
          style={{
            position: 'absolute',
            // The mark is drawn 2 inside its box of 22, and the frame's edge is where the ink starts.
            left: CARD.left - 2 * BRAND,
            top: 70,
            height: 44,
            display: 'flex',
            alignItems: 'center',
            gap: 10 * BRAND,
            fontWeight: 650,
            fontSize: 19 * BRAND,
            letterSpacing: '-0.025em',
          }}
        >
          <Mark size={22 * BRAND} />
          mdplane
        </div>
        <div
          style={{
            position: 'absolute',
            left: CARD.left,
            top: 178,
            width: 520,
            fontWeight: 700,
            fontSize: 54,
            lineHeight: 1.14,
            letterSpacing: '-0.02em',
          }}
        >
          {LINE}
        </div>
        <div
          style={{
            position: 'absolute',
            left: FIGURE.x + 24,
            // In the middle of the box, to the whole pixel, which keeps the stops and the line sharp.
            top: FIGURE.y + Math.floor((FIGURE.h - ROUTE_H) / 2),
          }}
        >
          {STEPS.map((label, i) => (
            <div
              key={label}
              style={{
                position: 'absolute',
                left: 0,
                top: i * ROW,
                height: STOP,
                display: 'flex',
                alignItems: 'center',
                gap: 22,
              }}
            >
              {i < STEPS.length - 1 ? (
                <div
                  style={{
                    position: 'absolute',
                    left: (STOP - RING) / 2,
                    top: STOP - 1,
                    width: RING,
                    height: ROW - STOP + 2,
                    background: c.action,
                  }}
                />
              ) : null}
              <div
                style={{
                  flex: 'none',
                  width: STOP,
                  height: STOP,
                  boxSizing: 'border-box',
                  border: `${RING}px solid ${c.action}`,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 650,
                  fontSize: 20,
                  color: c.action,
                }}
              >
                {i + 1}
              </div>
              <div
                style={{
                  fontWeight: 650,
                  fontSize: 28,
                  letterSpacing: '-0.02em',
                  whiteSpace: 'nowrap',
                }}
              >
                {label}
              </div>
            </div>
          ))}
        </div>
        <div
          style={{
            position: 'absolute',
            left: CARD.left,
            right: CARD.w - CARD.right,
            // The foot of the line: it puts the baseline level with the other cards'.
            bottom: 60,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            fontSize: 22,
            lineHeight: 1,
          }}
        >
          {/* From the site's footer: "mdplane is open source under the MIT licence." */}
          <span style={{ color: c.ink3 }}>Open source under the MIT licence</span>
          <span style={{ fontFamily: font.mono, color: c.ink2 }}>{ADDRESS}</span>
        </div>
      </div>
    </AbsoluteFill>
  )
}

export function Root() {
  return (
    <>
      <Composition
        id="mdplane"
        component={Film}
        durationInFrames={Math.round(DURATION * FPS)}
        fps={FPS}
        width={W}
        height={H}
        defaultProps={defaultProps}
        calculateMetadata={calculateMetadata}
      />
      <Still
        id="poster"
        component={Poster}
        width={W}
        height={H}
        defaultProps={defaultProps}
        calculateMetadata={calculateMetadata}
      />
      <Still id="card" component={Card} width={W} height={CARD_H} />
    </>
  )
}
