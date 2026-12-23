// /demo: the reader as a whole page, on a session that plays. `?session=release-2-4` is the recorded
// one that the landing page explains.
import { mountApp } from './app.ts'
import { Playback } from './playback.ts'
import { sampleSession } from './sample.ts'

// Far enough in to have work done, in progress and waiting.
const OPENING = 40

const reader = mountApp()
if (new URLSearchParams(location.search).get('session') === 'release-2-4') {
  reader.load(await sampleSession())
} else {
  const playback = new Playback([reader])
  await playback.start(OPENING)
  playback.play()
}
