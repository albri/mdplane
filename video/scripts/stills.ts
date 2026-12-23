// Renders a still for each beat of the film, or for the times in seconds given as arguments, to
// out/stills. Faster than a full render for checking layout.
import { mkdirSync } from 'node:fs'
import { bundle } from '@remotion/bundler'
import { renderStill, selectComposition } from '@remotion/renderer'
import { inlineFonts } from '../webpack.ts'

// A frame from each beat, once it has settled.
const BEATS = [
  0, 2.4, 3.3, 8, 10, 12, 15, 19, 21.6, 24.2, 27.8, 30, 32.4, 35.5, 38.5, 41, 44, 48.8, 54.8, 57.2,
  62.8, 66.4, 68, 71, 76, 79.5, 82, 84.8, 87, 93,
]
const times = process.argv.length > 2 ? process.argv.slice(2).map(Number) : BEATS
const AT_ONCE = 4

const serveUrl = await bundle({
  entryPoint: new URL('../src/index.ts', import.meta.url).pathname,
  webpackOverride: inlineFonts,
})
// Chrome headless shell from REMOTION_BROWSER, or else the one Remotion downloads.
const browserExecutable = process.env['REMOTION_BROWSER'] ?? null
const composition = await selectComposition({ serveUrl, id: 'mdplane', browserExecutable })
mkdirSync('out/stills', { recursive: true })

const queue = [...times]
async function work(): Promise<void> {
  for (let sec = queue.shift(); sec !== undefined; sec = queue.shift()) {
    const frame = Math.min(composition.durationInFrames - 1, Math.round(sec * composition.fps))
    const output = `out/stills/${sec.toFixed(1).padStart(5, '0')}s.png`
    // oxlint-disable-next-line no-await-in-loop -- each worker renders its stills in turn
    await renderStill({ serveUrl, composition, frame, output, browserExecutable })
    console.log(output)
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, work))
