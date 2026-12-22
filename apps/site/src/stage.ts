// The reader on the landing page, which plays the sample session.
import { post } from './art.ts'
import { $, motionOK } from './dom.ts'
import { Playback, type PlaybackState } from './playback.ts'
import { Reader } from './reader/reader.ts'
import type { Sample } from './sample.ts'

// Where the sample opens: the brief and its tasks are written, and the first agent has just started.
// The model at the top of the page is drawn with the last two of these entries, shortened.
const OPENING = 6

const PLAY: Record<PlaybackState, string> = {
  playing: 'Pause',
  paused: 'Play',
  ended: 'Play again',
}

// `orderOf` is where an agent comes among those in the sample, which sets its colour.
export function initStage(sample: Sample, orderOf: (name: string) => number): void {
  const playButton = $('#stage-play')

  const reader = new Reader($('#stage-reader'), { level: 3 })
  const playback = new Playback(reader, sample, {
    changed: (state) => {
      playButton.textContent = PLAY[state]
    },
    played: (entry) => post(entry, orderOf(entry.author)),
  })
  // Plays while the board or the model above it is on screen, until someone pauses it. With less
  // motion asked for, the session opens finished instead.
  let wanted = motionOK()
  playback.load(wanted ? OPENING : sample.log.length)

  playButton.addEventListener('click', () => {
    wanted = playback.state !== 'playing'
    if (!wanted) playback.pause()
    else {
      if (playback.state === 'ended') playback.load(OPENING)
      playback.play()
    }
  })

  const seen = new Set<Element>()
  const onScreen = new IntersectionObserver((changes) => {
    for (const { isIntersecting, target } of changes) {
      if (isIntersecting) seen.add(target)
      else seen.delete(target)
    }
    if (seen.size === 0) playback.pause()
    else if (wanted) playback.play()
  })
  onScreen.observe(reader.root)
  onScreen.observe($('.hero'))
}
