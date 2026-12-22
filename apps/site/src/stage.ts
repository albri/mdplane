// The reader on the landing page. It plays the sample session until someone makes a workspace of
// their own with the Try it dialog, and then follows that one live.
import { parseLink } from './api.ts'
import { post } from './art.ts'
import { $, $as, motionOK, scrollBehavior } from './dom.ts'
import { watch } from './live.ts'
import { Playback, type PlaybackState } from './playback.ts'
import { Reader } from './reader/reader.ts'
import type { Sample } from './sample.ts'

export type Stage = {
  // Follows a workspace from its read link, with a line saying what to expect. Resolves to whether
  // it connected.
  follow: (read: string, text: string) => Promise<boolean>
  say: (text: string) => void
}

// Where the sample opens: the brief and its tasks are written, and the first agent has just started.
// The model at the top of the page is drawn with the last two of these entries, shortened.
const OPENING = 6

const PLAY: Record<PlaybackState, string> = {
  playing: 'Pause',
  paused: 'Play',
  ended: 'Play again',
}

// `orderOf` is where an agent comes among those in the sample, which sets its colour.
export function initStage(sample: Sample, orderOf: (name: string) => number): Stage {
  const stage = $('#stage')
  const title = $('#stage-h')
  const text = $('#stage-text')
  const open = $as(HTMLAnchorElement, '#stage-open')
  const playButton = $('#stage-play')
  // Shown only while the stage follows someone's own workspace.
  const own = [$('#stage-back'), $('#stage-links')]
  const about = { title: title.textContent, text: text.textContent, href: open.href }

  const reader = new Reader($('#stage-reader'), { level: 3 })
  const playback = new Playback(reader, sample, {
    changed: (state) => {
      playButton.textContent = PLAY[state]
    },
    played: (entry) => post(entry, orderOf(entry.author)),
  })
  let stop: (() => void) | null = null
  // Plays while the board or the model above it is on screen, until someone pauses it. With less
  // motion asked for, the session opens finished instead.
  let wanted = motionOK()
  playback.load(wanted ? OPENING : sample.log.length)

  const setOwn = (following: boolean) => {
    for (const button of own) button.hidden = !following
    playButton.hidden = following
  }

  playButton.addEventListener('click', () => {
    wanted = playback.state !== 'playing'
    if (!wanted) playback.pause()
    else {
      if (playback.state === 'ended') playback.load(OPENING)
      playback.play()
    }
  })

  own[0]?.addEventListener('click', () => {
    stop?.()
    stop = null
    playback.load(sample.log.length)
    title.textContent = about.title
    text.textContent = about.text
    open.href = about.href
    setOwn(false)
    playButton.focus()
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

  return {
    async follow(read, expect) {
      const link = parseLink(read)
      if (!link) return false
      wanted = false
      playback.pause()
      stop?.()
      stop = null
      // The heading changes before focus moves to the stage, so focus announces the new one.
      title.textContent = 'Your workspace, live'
      text.textContent = 'Connecting to your workspace…'
      setOwn(true)
      stage.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
      stage.focus({ preventScroll: true })
      try {
        const watching = await watch(link, reader, {
          onStatus: (status) => {
            if (status === 'ended') {
              text.textContent = 'This workspace has expired or its link was revoked.'
            }
          },
        })
        stop = watching.stop
        text.textContent = expect
        open.href = read
        return true
      } catch {
        text.textContent =
          "Couldn't connect to your workspace. Check your connection and try again."
        return false
      }
    },
    say(line) {
      text.textContent = line
    },
  }
}
