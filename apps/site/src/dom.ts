import { html, nothing, type TemplateResult } from 'lit-html'
import {
  Directive,
  directive,
  type ElementPart,
  PartType,
  type PartInfo,
} from 'lit-html/directive.js'

// Element lookups check the element's type at runtime instead of asserting it.
export function $as<T extends Element>(
  type: abstract new () => T,
  selector: string,
  root: ParentNode = document,
): T {
  const found = root.querySelector(selector)
  if (!(found instanceof type)) throw new Error(`Missing ${type.name} ${selector}`)
  return found
}

export const $ = (selector: string, root: ParentNode = document) => $as(HTMLElement, selector, root)

export const $$ = (selector: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll(selector)).filter((el) => el instanceof HTMLElement)

// A screen laid out for a phone, as in styles/app.css and styles/reader.css.
export const PHONE = '(width < 760px)'
export const onPhone = () => window.matchMedia(PHONE).matches

export const motionOK = () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function clock(timeZone?: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
  return (time: number | string) => format.format(new Date(time))
}

export function dateTime(timeZone?: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  })
  return (time: number | string) => format.format(new Date(time))
}

// Today by name, and any other day by its date.
export function dayName(timeZone?: string) {
  const format = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(timeZone ? { timeZone } : {}),
  })
  return (time: number | string) => {
    const day = format.format(new Date(time))
    return day === format.format(new Date()) ? 'Today' : day
  }
}

type Heading = (content: unknown, id: unknown, name: unknown) => TemplateResult
const HEADINGS: Heading[] = [
  (content, id, name) => html`<h1 id=${id} class=${name}>${content}</h1>`,
  (content, id, name) => html`<h2 id=${id} class=${name}>${content}</h2>`,
  (content, id, name) => html`<h3 id=${id} class=${name}>${content}</h3>`,
  (content, id, name) => html`<h4 id=${id} class=${name}>${content}</h4>`,
  (content, id, name) => html`<h5 id=${id} class=${name}>${content}</h5>`,
]
const lowest: Heading = (content, id, name) => html`<h6 id=${id} class=${name}>${content}</h6>`

// A heading at a level chosen at runtime, so a component's outline can nest inside any page's.
export function heading(
  level: number,
  content: unknown,
  { id, className }: { id?: string; className?: string } = {},
): TemplateResult {
  return (HEADINGS[Math.max(level, 1) - 1] ?? lowest)(content, id ?? nothing, className ?? nothing)
}

class CssProps extends Directive {
  constructor(part: PartInfo) {
    super(part)
    if (part.type !== PartType.ELEMENT) throw new Error('cssProps() goes on an element')
  }
  render(_props: Record<`--${string}`, string>) {
    return nothing
  }
  override update(part: ElementPart, [props]: [Record<`--${string}`, string>]) {
    if (part.element instanceof HTMLElement) {
      for (const [name, value] of Object.entries(props)) part.element.style.setProperty(name, value)
    }
    return nothing
  }
}

// Sets custom properties through the CSSOM, which the content security policy allows. lit-html's
// styleMap() writes a style attribute on first render, and the policy blocks inline styles.
export const cssProps = directive(CssProps)

const THEMES = ['system', 'light', 'dark'] as const
type Theme = (typeof THEMES)[number]

export function initTheme(): void {
  const button = $('#theme-btn')
  const label = $('#theme-label')
  let theme: Theme = 'system'
  try {
    theme = THEMES.find((t) => t === localStorage.getItem('mdplane-theme')) ?? 'system'
  } catch {
    // Storage can be unavailable; the system theme still works.
  }
  const apply = (next: Theme) => {
    theme = next
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
    const name = theme.charAt(0).toUpperCase() + theme.slice(1)
    label.textContent = name
    button.setAttribute('aria-label', `Colour theme: ${name}. Change theme`)
  }
  apply(theme)
  button.addEventListener('click', () => {
    apply(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? 'system')
    try {
      localStorage.setItem('mdplane-theme', theme)
    } catch {
      // Not remembered, which is fine.
    }
  })
}

// Whether the text reached the clipboard. A browser can refuse, so callers need a fallback.
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
