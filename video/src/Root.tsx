import { Composition, Still } from 'remotion'
import { DURATION, Film } from './Film.tsx'
import {
  BUILT,
  Card,
  CARD_SIZE,
  HOW,
  HowItIsBuilt,
  HowItWorks,
  Poster,
  POSTER,
  TOUCH_ICON,
  TouchIcon,
} from './stills.tsx'
import { FPS, H, W } from './theme.ts'

export function Root() {
  return (
    <>
      <Composition
        id="mdplane"
        component={Film}
        durationInFrames={DURATION * FPS}
        fps={FPS}
        width={W}
        height={H}
      />
      <Still id="poster" component={Poster} {...POSTER} />
      <Still id="how-it-works" component={HowItWorks} {...HOW} />
      <Still id="how-it-is-built" component={HowItIsBuilt} {...BUILT} />
      <Still id="card" component={Card} {...CARD_SIZE} />
      <Still id="touch-icon" component={TouchIcon} {...TOUCH_ICON} />
    </>
  )
}
