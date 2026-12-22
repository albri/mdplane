// Plays one of the film's sounds. Each scene puts its sounds beside the movements they belong to and
// takes both from the same times.
import { Html5Audio, Sequence, staticFile } from 'remotion'
import type { SoundName } from './synth.ts'
import { FPS } from './theme.ts'

export const Sound = ({ name, at }: { name: SoundName; at: number }) => (
  <Sequence from={Math.round(at * FPS)} layout="none" name={name}>
    <Html5Audio src={staticFile(`sounds/${name}.wav`)} />
  </Sequence>
)
