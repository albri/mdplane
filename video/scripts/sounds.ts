// Writes the film's sounds to public/sounds, where Remotion reads them from.
import { mkdirSync, writeFileSync } from 'node:fs'
import { SOUNDS, wav } from '../src/synth.ts'

const folder = new URL('../public/sounds/', import.meta.url)
mkdirSync(folder, { recursive: true })
for (const [name, make] of Object.entries(SOUNDS)) {
  writeFileSync(new URL(`${name}.wav`, folder), wav(make()))
}
