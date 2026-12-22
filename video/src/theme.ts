// The site's own styles, so the film's colours, type, drawings and reader are the ones that ship.
import { continueRender, delayRender } from 'remotion'
import '../../apps/site/src/styles/main.css'
import './film.css'

export const FPS = 60
export const W = 1920
export const H = 1080
// The left edge of every statement.
export const X = 120

// Two of the site's grounds (--band and --deep), as colours that can be mixed.
export const BLUE = '#2350ee'
export const DEEP = '#0b1a52'

export const SANS = 'var(--font-sans)'
export const MONO = 'var(--font-mono)'

document.documentElement.dataset.theme = 'light'

// No frame is drawn until both fonts are in.
const fonts = delayRender('Loading the fonts')
void Promise.all(
  ["400 1em 'Schibsted Grotesk'", "1em 'Fragment Mono'"].map((font) => document.fonts.load(font)),
).then(() => continueRender(fonts))
