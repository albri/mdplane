// The chain demo: the end of the sample's log, stacked as its entries are, each on the one before it.
// Changing an old one pulls it out from under every entry after it.
import { verifyChain } from '@mdplane/contract/core'
import { $, $as, motionOK } from './dom.ts'
import type { Sample } from './sample.ts'
import { backToFront, FRAMES, sidesOf, Tower } from './tower.ts'

const FIRST = 14
const EDITED = 16
// A result someone would rather have had.
const [FROM, TO] = ['green', 'red']

const make = (name: string, className: string, text = '') => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name)
  el.setAttribute('class', className)
  el.textContent = text
  return el
}

export function initChainDemo(sample: Sample): void {
  const picture = $as(SVGSVGElement, '#chain')
  const out = $('#chain-out')
  const verifyButton = $as(HTMLButtonElement, '[data-chain="verify"]')
  const tamperButton = $as(HTMLButtonElement, '[data-chain="tamper"]')
  const undoButton = $as(HTMLButtonElement, '[data-chain="undo"]')

  const shown = sample.log.slice(FIRST - 1)
  const tower = new Tower(shown.length, EDITED - FIRST)
  // An entry says which it is and who posted it on one side, and its hash on the other. Only the one
  // that's changed is ever seen from above, so that's where it says so.
  const blocks = shown.map(({ seq, author, hash }) => {
    const block = make('g', 'block is-built')
    const paths = [0, 1, 2].map(() => make('path', ''))
    const words = {
      left: make('text', '', `#${seq} ${author.replace(/@.*/, '')}`),
      front: make('text', 'digest', hash.slice(0, 7)),
      top: make('text', 'change', 'Edited'),
    }
    // In place all along, and seen once it's been checked.
    words.front.append(make('tspan', 'ok', ' ✓'))
    block.style.setProperty('--i', String(seq - FIRST))
    block.append(...paths, words.left, words.front)
    if (seq === EDITED) block.append(words.top)
    return { block, paths, words: Object.entries(words) }
  })

  let order = ''
  const draw = (frame: number) => {
    const poses = tower.at(frame)
    for (const [i, { block, paths, words }] of blocks.entries()) {
      const pose = poses[i]
      if (!pose) continue
      const sides = sidesOf(pose)
      for (const [n, path] of paths.entries()) {
        const side = sides[n]
        path.setAttribute('d', side?.d ?? '')
        path.style.setProperty('--shade', `${side?.shade ?? 0}%`)
      }
      for (const [name, text] of words) {
        const side = sides.find((s) => s.name === name)
        text.toggleAttribute('hidden', !side)
        if (side) text.setAttribute('transform', side.text)
      }
      block.classList.toggle('is-edited', frame > 0 && i === EDITED - FIRST)
      block.classList.toggle('is-wrong', frame > 0 && i >= EDITED - FIRST)
    }
    const next = backToFront(poses)
    if (next.join() === order) return
    order = next.join()
    picture.append(...next.flatMap((i) => blocks[i]?.block ?? []))
  }

  // Runs to a frame, forwards or back, and says whether it got there before being sent elsewhere.
  let [at, running] = [0, 0]
  const run = (to: number, rate: number) =>
    new Promise<boolean>((resolve) => {
      const turn = ++running
      let last: number | null = null
      const next = (now: number) => {
        if (turn !== running) return resolve(false)
        const by = Math.min(50, now - (last ?? now)) * 0.06 * rate
        last = now
        at = to > at ? Math.min(to, at + by) : Math.max(to, at - by)
        if (!motionOK()) at = to
        draw(Math.round(at))
        if (at === to) resolve(true)
        else requestAnimationFrame(next)
      }
      requestAnimationFrame(next)
    })

  const say = (text: string, tone: 'is-ok' | 'is-bad' | null = null) => {
    out.textContent = text
    out.classList.remove('is-ok', 'is-bad')
    if (tone) out.classList.add(tone)
  }
  const log = (changed: boolean) =>
    sample.log.map((e) =>
      changed && e.seq === EDITED ? { ...e, body: e.body?.replace(FROM, TO) ?? null } : e,
    )
  const verify = async () => {
    const result = await verifyChain(log(undoButton.hidden === false))
    picture.classList.toggle('is-ok', result.ok)
    if (result.ok) {
      say(
        `All ${sample.log.length} entries match their hashes. The head hash is ${result.head.slice(0, 7)}.`,
        'is-ok',
      )
    } else {
      say(
        `Entry #${result.brokenAt} no longer matches its hash, so the chain is broken from #${result.brokenAt} onward.`,
        'is-bad',
      )
    }
  }
  const change = async () => {
    tamperButton.hidden = true
    undoButton.hidden = false
    picture.classList.remove('is-ok')
    say(`Entry #${EDITED} now says CI is ${TO}, but its stored hash still describes the original.`)
    if (await run(FRAMES, 1)) await verify()
  }

  // It falls by itself the first time all of it is in view, so it's seen by people who press nothing.
  // Only what they ask for is read out.
  let asked = false
  const ask = (does: () => Promise<unknown>) => () => {
    asked = true
    out.ariaLive = 'polite'
    return does()
  }
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return
      seen.disconnect()
      setTimeout(() => {
        if (!asked) void change()
      }, 1000)
    },
    { threshold: 0.95 },
  )
  if (motionOK()) seen.observe(picture)

  verifyButton.addEventListener('click', ask(verify))
  tamperButton.addEventListener(
    'click',
    ask(() => {
      const fallen = change()
      undoButton.focus()
      return fallen
    }),
  )
  undoButton.addEventListener(
    'click',
    ask(() => {
      undoButton.hidden = true
      tamperButton.hidden = false
      tamperButton.focus()
      say(`Entry #${EDITED} is back to its original text.`)
      return run(0, 2.5)
    }),
  )
  draw(0)
}
