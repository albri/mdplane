// Plays one of the film's sounds. They take their times from script.ts, as the movements they belong
// to do.
import { Html5Audio, Sequence, staticFile } from 'remotion'
import type { SoundName } from './synth.ts'
import { FPS } from './theme.ts'

export const Sound = ({ name, at, level = 1 }: { name: SoundName; at: number; level?: number }) => (
  <Sequence from={Math.round(at * FPS)} layout="none" name={name}>
    <Html5Audio src={staticFile(`sounds/${name}.wav`)} volume={level} />
  </Sequence>
)
