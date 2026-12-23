// The session that plays on the landing page, in the picture at the top and in the reader under it.
import { $, $$ } from './dom.ts'
import { Hero } from './hero.ts'
import { Playback, type PlaybackState } from './playback.ts'
import { isView, Reader } from './reader/reader.ts'

// The job is planned and the first few agents have started.
const OPENING = 6

const PLAY: Record<PlaybackState, string> = {
  playing: 'Pause',
  paused: 'Play',
  ended: 'Play again',
}

export async function initStage(): Promise<void> {
  const stage = $('#stage')
  const playButton = $('#stage-play')
  const reader = new Reader($('#stage-reader'), { level: 3 })
  const hero = new Hero($('#hero-picture'), (task) => {
    stage.scrollIntoView()
    reader.open(task)
  })
  const playback = new Playback([hero, reader], (state) => {
    playButton.textContent = PLAY[state]
  })
  await playback.start(OPENING)

  // Plays while either is on screen, until someone pauses it.
  let wanted = true
  playButton.addEventListener('click', async () => {
    wanted = playback.state !== 'playing'
    if (!wanted) return playback.pause()
    if (playback.state === 'ended') await playback.start(OPENING)
    playback.play()
  })

  for (const button of $$('#stage-views button')) {
    button.addEventListener('click', () => {
      const { view, file } = button.dataset
      if (isView(view)) reader.setView(view, file)
      stage.scrollIntoView()
    })
  }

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
