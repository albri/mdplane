// The film's sounds, worked out from code as its drawings are. They have the drawings' vocabulary: a
// slab is a soft knock, each agent is a note of its own, and the link is a thin tone. The five
// agents' notes make one chord, which closes the film.
const RATE = 48_000

export type Stereo = [left: Float32Array, right: Float32Array]

const seconds = (n: number) => Math.round(n * RATE)
const db = (n: number) => 10 ** (n / 20)

// The same noise every time, so every render sounds the same.
function noise(): () => number {
  let state = 0x2f6e2b1
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 0x8000_0000 - 1
  }
}

// ---------- what a sound is made of ----------

type Partial = [ratio: number, level: number, ring: number]

// Struck wood: a bar tuned so its second overtone is two octaves up, under a soft mallet.
const BAR: Partial[] = [
  [1, 1, 0.42],
  [2, 0.1, 0.2],
  [4, 0.16, 0.08],
  [9.2, 0.04, 0.025],
]
// A block's overtones don't line up, so it knocks and has no clear note.
const BLOCK: Partial[] = [
  [1, 1, 0.09],
  [2.76, 0.4, 0.05],
  [5.4, 0.18, 0.025],
]

type Strike = {
  at?: number
  level?: number
  partials?: Partial[]
  // How long it rings, against how long it would.
  ring?: number
  // How far its pitch slides, in semitones, and over how long.
  bend?: number
  over?: number
}

function strike(
  into: Float32Array,
  pitch: number,
  { at = 0, level = 0, partials = BAR, ring = 1, bend = 0, over = 1 }: Strike = {},
): void {
  const from = seconds(at)
  for (const [ratio, share, decay] of partials) {
    let phase = 0
    for (let i = 0; from + i < into.length; i++) {
      const t = i / RATE
      const slid = bend === 0 ? 1 : 2 ** ((bend * Math.min(1, t / over)) / 12)
      phase += (2 * Math.PI * pitch * ratio * slid) / RATE
      // A few milliseconds of attack, which is what makes the mallet soft.
      const attack = Math.min(1, t / 0.004)
      const loudness = attack * Math.exp(-t / (decay * ring))
      if (t > 0.05 && loudness < 1e-5) break
      into[from + i] = (into[from + i] ?? 0) + Math.sin(phase) * loudness * share * db(level)
    }
  }
}

// Air: noise with its top and its rumble taken off, swelling and dying away over `length`.
function air(
  into: Float32Array,
  { at = 0, length, level, cut }: { at?: number; length: number; level: number; cut: number },
): void {
  const next = noise()
  const k = 1 - Math.exp((-2 * Math.PI * cut) / RATE)
  const rumble = 1 - Math.exp((-2 * Math.PI * 120) / RATE)
  let [a, b, c, low] = [0, 0, 0, 0]
  const count = seconds(length)
  for (let i = 0; i < count && seconds(at) + i < into.length; i++) {
    a += k * (next() - a)
    b += k * (a - b)
    c += k * (b - c)
    low += rumble * (c - low)
    const swell = Math.sin((Math.PI * i) / count) ** 2
    const j = seconds(at) + i
    into[j] = (into[j] ?? 0) + (c - low) * swell * db(level)
  }
}

// ---------- the room ----------

// A small, dark room that every sound is in: eight echoes that feed one another and lose their top.
const ECHOES = [1427, 1621, 1867, 2053, 2251, 2473, 2707, 2957]
const TAIL = 1.1

function inRoom(dry: Float32Array, { pan = 0, wet = -15 } = {}): Stereo {
  const lines = ECHOES.map((length) => new Float32Array(length))
  const dulled = ECHOES.map(() => 0)
  const keep = ECHOES.map((length) => 10 ** ((-3 * length) / (RATE * TAIL)))
  const left = new Float32Array(dry.length)
  const right = new Float32Array(dry.length)
  const [toLeft, toRight] = [
    Math.cos(((pan + 1) * Math.PI) / 4),
    Math.sin(((pan + 1) * Math.PI) / 4),
  ]
  for (let i = 0; i < dry.length; i++) {
    const out = lines.map((line) => line[i % line.length] ?? 0)
    const shared = (out.reduce((sum, x) => sum + x, 0) * 2) / out.length
    const now = dry[i] ?? 0
    for (const [n, line] of lines.entries()) {
      dulled[n] = (dulled[n] ?? 0) + 0.35 * ((out[n] ?? 0) - shared - (dulled[n] ?? 0))
      line[i % line.length] = now + (dulled[n] ?? 0) * (keep[n] ?? 0)
    }
    const side = (from: number) =>
      out.reduce((sum, x, n) => (n % 2 === from ? sum + (n % 4 < 2 ? x : -x) : sum), 0) / 2
    left[i] = now * toLeft + side(0) * db(wet)
    right[i] = now * toRight + side(1) * db(wet)
  }
  return [left, right]
}

// A sound `length` seconds long, faded at its very end so it never stops with a click.
function sound(
  length: number,
  make: (into: Float32Array) => void,
  room: { pan?: number; wet?: number } = {},
): Stereo {
  const dry = new Float32Array(seconds(length))
  make(dry)
  const both = inRoom(dry, room)
  const fade = seconds(0.15)
  for (const side of both) {
    for (let i = 0; i < fade; i++) {
      const j = side.length - 1 - i
      side[j] = ((side[j] ?? 0) * i) / fade
    }
  }
  return both
}

// ---------- the sounds ----------

// D3, and the notes above it: D, F sharp, A, B and E, one for each agent in the order they arrive.
const BASE = 146.83
const NOTES = [293.66, 369.99, 440, 493.88, 659.26] as const
const PANS = [-0.3, -0.15, 0, 0.15, 0.3]
// The five entries of the chain climb the same key.
const CHAIN = [293.66, 329.63, 369.99, 440, 493.88]
const FLAT = 2 ** (-0.7 / 12)

const knock = (into: Float32Array, level: number, at = 0) => {
  strike(into, BASE, { at, level, partials: BLOCK })
  air(into, { at, length: 0.07, level: level - 2, cut: 1400 })
}

// One sound for each of some pitches, numbered from 0.
const each = (
  name: string,
  pitches: readonly number[],
  make: (pitch: number, i: number) => Stereo,
): Record<string, () => Stereo> =>
  Object.fromEntries(pitches.map((pitch, i) => [`${name}-${i}`, () => make(pitch, i)]))

export type SoundName =
  | 'slab'
  | 'refused'
  | 'quiet'
  | 'link'
  | 'move'
  | 'press'
  | 'close'
  | `${'agent' | 'claim' | 'done' | 'entry' | 'broken'}-${number}`

export const SOUNDS: Record<SoundName, () => Stereo> = {
  slab: () => sound(1.2, (into) => knock(into, -12)),
  // An agent arrives, or says something.
  ...each('agent', NOTES, (pitch, i) =>
    sound(2.8, (s) => strike(s, pitch, { level: -15 }), { pan: PANS[i] ?? 0 }),
  ),
  // It takes a task: its note, and the block going into its place.
  ...each('claim', NOTES, (pitch, i) =>
    sound(
      2.8,
      (into) => {
        knock(into, -15)
        strike(into, pitch, { level: -14 })
      },
      { pan: (PANS[i] ?? 0) / 2 },
    ),
  ),
  // It finishes one: its note, then the key's own.
  ...each('done', NOTES, (pitch) =>
    sound(3.2, (into) => {
      strike(into, pitch, { level: -16 })
      strike(into, BASE * 4, { at: 0.11, level: -14, ring: 1.3 })
    }),
  ),
  // opencode finds the place taken: its note, stopped short, twice.
  refused: () =>
    sound(1, (into) => {
      for (const at of [0, 0.13]) {
        strike(into, NOTES[3] / 2, { at, level: -14, ring: 0.12 })
        knock(into, -17, at)
      }
    }),
  // gemini goes quiet: its note runs down.
  quiet: () =>
    sound(3, (into) => strike(into, NOTES[4], { level: -18, ring: 1.4, bend: -3, over: 0.9 })),
  // The link being drawn.
  link: () =>
    sound(2.8, (into) => {
      for (let i = 0; i < seconds(0.9); i++) {
        const swell = Math.sin((Math.PI * i) / seconds(0.9)) ** 2
        into[i] = Math.sin((2 * Math.PI * 880 * i) / RATE) * swell * db(-33)
      }
    }),
  // The camera moving, or the board coming up.
  move: () => sound(2.6, (into) => air(into, { length: 1.8, level: -8, cut: 420 }), { wet: -12 }),
  press: () =>
    sound(0.5, (into) => strike(into, 1250, { level: -24, partials: BLOCK, ring: 0.18 }), {
      wet: -24,
    }),
  // An entry joins the chain.
  ...each('entry', CHAIN, (pitch) =>
    sound(2.8, (into) => {
      knock(into, -17)
      strike(into, pitch, { level: -16 })
    }),
  ),
  // Its hash is wrong: it's hollow, and out of tune with the rest.
  ...each('broken', CHAIN, (pitch) =>
    sound(2.8, (into) => {
      knock(into, -15)
      strike(into, pitch * FLAT, { level: -16, ring: 0.7 })
      strike(into, pitch, { level: -22, ring: 0.7 })
    }),
  ),
  // All five agents at once, over the file they share.
  close: () =>
    sound(
      5.4,
      (into) => {
        strike(into, BASE, { level: -17, ring: 3 })
        for (const [i, pitch] of NOTES.entries())
          strike(into, pitch, { at: 0.05 + i * 0.05, level: -20, ring: 3 })
      },
      { wet: -12 },
    ),
}

// 16-bit PCM, which every browser reads.
export function wav([left, right]: Stereo): Uint8Array {
  const bytes = new Uint8Array(44 + left.length * 4)
  const view = new DataView(bytes.buffer)
  const text = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at)
  text(0, 'RIFF')
  view.setUint32(4, bytes.length - 8, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 4, true)
  view.setUint16(32, 4, true)
  view.setUint16(34, 16, true)
  text(36, 'data')
  view.setUint32(40, left.length * 4, true)
  for (let i = 0; i < left.length; i++) {
    view.setInt16(44 + i * 4, Math.max(-1, Math.min(1, left[i] ?? 0)) * 32_767, true)
    view.setInt16(46 + i * 4, Math.max(-1, Math.min(1, right[i] ?? 0)) * 32_767, true)
  }
  return bytes
}
