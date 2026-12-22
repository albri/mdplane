// A small markdown reader for file bodies and messages. Anyone with an append or write link can write
// the text a reader shows, so the text is parsed into a few node types and rendered with lit-html,
// which escapes every string. Nothing is ever parsed as HTML, and links keep only safe targets.
import { html, nothing, type TemplateResult } from 'lit-html'
import { heading } from './dom.ts'

export type Inline =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; children: Inline[] }
  | { type: 'em'; children: Inline[] }
  | { type: 'link'; href: string; children: Inline[] }

export type Block =
  | { type: 'heading'; depth: number; children: Inline[] }
  | { type: 'paragraph'; children: Inline[] }
  | { type: 'list'; ordered: boolean; items: Item[] }
  | { type: 'quote'; children: Block[] }
  | { type: 'code'; text: string }
  | { type: 'rule' }

// An item's `number` is its own, in a list that has them.
export type Item = { number: number | null; children: Block[] }

// http(s), root-relative and fragment links only. `//` and `/\` are protocol-relative in
// browsers, so they could point anywhere.
export const isSafeHref = (href: string) =>
  /^(https?:\/\/|\/|#)/i.test(href) && !/^\/[/\\]/.test(href)

// Where the next match of `pattern` starts, at or after `from`. Openers are tried left to right,
// so searches only move forward and an answer stays good until they pass it. That keeps a body
// full of openers that never close, like 256 KB of `[`, to one read of the text.
function finder(text: string, search: RegExp): (from: number) => number {
  let start = Infinity
  let found = -1
  return (from) => {
    if (from >= start && (found === -1 || found >= from)) return found
    search.lastIndex = from
    found = search.exec(text)?.index ?? -1
    start = from
    return found
  }
}

// Most agents write an address as it is, with no markup around it.
const ADDRESS = /\bhttps?:\/\/[\p{L}\p{N}[][^\s<>"`]*/gu
const ENDS_SENTENCE = new Set(".,;:!?'*_~)]")

// How long an address is without what ends the sentence it's in. A closing bracket is part of it
// only when the address opened one.
function lengthOf(address: string): number {
  let unopened = address.split(')').length - address.split('(').length
  let end = address.length
  while (ENDS_SENTENCE.has(address.charAt(end - 1))) {
    if (address[end - 1] === ')' && unopened-- <= 0) break
    end--
  }
  return end
}

// Text with each address in it as a link.
function linked(text: string): Inline[] {
  const nodes: Inline[] = []
  let from = 0
  for (const { 0: match, index } of text.matchAll(ADDRESS)) {
    const end = lengthOf(match)
    const href = match.slice(0, end)
    if (index > from) nodes.push({ type: 'text', text: text.slice(from, index) })
    nodes.push({ type: 'link', href, children: [{ type: 'text', text: href }] })
    from = index + end
  }
  if (from < text.length) nodes.push({ type: 'text', text: text.slice(from) })
  return nodes
}

// Global so that `lastIndex` sets where each search starts. Every search sets it first.
const TICK = /`/g
const STAR = /\*/g
const CLOSE = /]/g
const HREF_END = /[)\s]/g

// Whether the stars at `i`, around the text from `from` to `to`, mark it. Stars are in patterns, sums
// and code as well, and all of `src/**/*.ts`, `*.log`, `2*3*4`, `count(*)` and `f(*a, **b)` has to
// stay as it was written.
function marks(text: string, i: number, from: number, to: number): boolean {
  const before = text[i - 1] === '*' ? text[i - 2] : text[i - 1]
  const first = text.charAt(from)
  if (/[A-Za-z0-9/]/.test(before ?? '') || /[\s,;:!?)\]}|=]/.test(first)) return false
  // After two stars a dot starts a file's name, as in **.env**. After one it's a pattern.
  return !(first === '.' && from === i + 1) && !/[\s/(]/.test(text.charAt(to - 1))
}

// `code`, **strong**, *em* and [label](href), matched as /`([^`]+)`|\*\*([^*]+)\*\*|
// \*([^*]+)\*|\[([^\]]+)\]\(([^)\s]+)\)/ would, but in one pass, and with only the stars that
// mark something. A regex retries the rest of the text from every unclosed opener, which is quadratic.
// A link's own label holds no more links.
export function parseInline(text: string, links = true): Inline[] {
  const nodes: Inline[] = []
  // Adjacent text joins up, so a refused link reads as the text around it.
  const addText = (part: string) => {
    const last = nodes.at(-1)
    if (last?.type === 'text') last.text += part
    else if (part) nodes.push({ type: 'text', text: part })
  }
  const tick = finder(text, TICK)
  const star = finder(text, STAR)
  const close = finder(text, CLOSE)
  const hrefEnd = finder(text, HREF_END)
  // Text from `plain` up to `i` hasn't been emitted yet.
  let plain = 0
  let i = 0
  const emit = (node: Inline, next: number) => {
    addText(text.slice(plain, i))
    nodes.push(node)
    i = plain = next
  }
  while (i < text.length) {
    const c = text[i]
    if (c === '`') {
      const end = tick(i + 1)
      if (end > i + 1) {
        emit({ type: 'code', text: text.slice(i + 1, end) }, end + 1)
        continue
      }
    } else if (c === '*' && text[i + 1] === '*') {
      const end = star(i + 2)
      if (end > i + 2 && text[end + 1] === '*' && marks(text, i, i + 2, end)) {
        emit({ type: 'strong', children: parseInline(text.slice(i + 2, end), links) }, end + 2)
        continue
      }
    } else if (c === '*') {
      const end = star(i + 1)
      if (end !== -1 && marks(text, i, i + 1, end)) {
        emit({ type: 'em', children: parseInline(text.slice(i + 1, end), links) }, end + 1)
        continue
      }
    } else if (c === '[') {
      const labelEnd = close(i + 1)
      const end = labelEnd > i + 1 && text[labelEnd + 1] === '(' ? hrefEnd(labelEnd + 2) : -1
      if (end > labelEnd + 2 && text[end] === ')') {
        const href = text.slice(labelEnd + 2, end)
        if (isSafeHref(href)) {
          const label = parseInline(text.slice(i + 1, labelEnd), false)
          emit({ type: 'link', href, children: label }, end + 1)
        } else {
          // A refused link stays text, label and all.
          i = end + 1
        }
        continue
      }
    }
    i++
  }
  addText(text.slice(plain))
  if (!links) return nodes
  return nodes.flatMap((node) => (node.type === 'text' ? linked(node.text) : [node]))
}

// `s` lets the last part match anything. Without it, a line that holds one of the separators `.` stops
// at would be tried again from every space before it.
const HEADING = /^(#{1,6})\s+(.*)$/s
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/s
const RULE = /^(-{3,}|\*{3,})\s*$/
// Code on the same line as its fence, as in ```npm ci```, isn't a block of it.
const FENCE = /^(\s*)(`{3,})[^`]*$/

// Quotes and lists nest by recursion, so a line of thousands of `>` would overflow the stack. Deeper
// ones read as text.
const MAX_DEPTH = 8

const isNumbered = (item: RegExpExecArray) => /\d/.test(item[2] ?? '')
const isBlank = (line: string) => line.trim() === ''
const indentOf = (line: string) => line.length - line.trimStart().length
// Takes up to `width` of the space a line starts with.
const outdent = (line: string, width: number) => line.slice(Math.min(indentOf(line), width))

const startsBlock = (line: string) =>
  line.startsWith('>') || [HEADING, ITEM, RULE, FENCE].some((mark) => mark.test(line))

export function parse(source: string, depth = 0): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  const take = (test: (line: string) => boolean) => {
    const run: string[] = []
    while (i < lines.length && test(lines[i] ?? '')) run.push(lines[i++] ?? '')
    return run
  }
  const skipBlank = (from: number) => {
    let next = from
    while (next < lines.length && isBlank(lines[next] ?? '')) next++
    return next
  }
  // What an item holds: its own line, the lines its text runs on to, and whatever is set in further
  // than its marker, which can come after a blank line. All of it moves left by the same amount, so
  // code keeps its shape however far the item was set in.
  const takeItem = ([, space = '', marker = '', gap = '', text = '']: RegExpExecArray) => {
    const inside: string[] = []
    let width = space.length + marker.length + gap.length
    i++
    for (;;) {
      const next = skipBlank(i)
      const line = lines[next]
      if (line === undefined) break
      const indent = indentOf(line)
      if (indent > space.length) width = Math.min(width, indent)
      else if (next > i || startsBlock(line)) break
      while (i <= next) inside.push(lines[i++] ?? '')
    }
    return parse([text, ...inside.map((l) => outdent(l, width))].join('\n'), depth + 1)
  }
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const fence = FENCE.exec(line)
    const title = HEADING.exec(line)
    const item = depth < MAX_DEPTH ? ITEM.exec(line) : null
    if (isBlank(line)) {
      i++
    } else if (fence) {
      const [, space = '', ticks = ''] = fence
      i++
      // Closed by as many ticks or more, so code can hold shorter fences of its own.
      const code = take((l) => !(l.trim().startsWith(ticks) && /^\s*`+\s*$/.test(l)))
      blocks.push({ type: 'code', text: code.map((l) => outdent(l, space.length)).join('\n') })
      i++
    } else if (title) {
      blocks.push({
        type: 'heading',
        depth: title[1]?.length ?? 1,
        children: parseInline(title[2] ?? ''),
      })
      i++
    } else if (item) {
      const ordered = isNumbered(item)
      const items: Item[] = []
      let next: RegExpExecArray | null = item
      let number = -1
      let written = -1
      while (next && isNumbered(next) === ordered) {
        // As it was written, since a log can skip from 2 to 5 or count down. Some lists number every
        // item 1, and those are counted.
        if (ordered) {
          const own = Number.parseInt(next[2] ?? '', 10)
          number = own === written ? number + 1 : own
          written = own
        }
        items.push({ number: ordered ? number : null, children: takeItem(next) })
        // A blank line between two items doesn't end their list.
        const after = skipBlank(i)
        next = ITEM.exec(lines[after] ?? '')
        if (next && isNumbered(next) === ordered) i = after
      }
      blocks.push({ type: 'list', ordered, items })
    } else if (line.startsWith('>') && depth < MAX_DEPTH) {
      const quoted = take((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''))
      blocks.push({ type: 'quote', children: parse(quoted.join('\n'), depth + 1) })
    } else if (RULE.test(line)) {
      blocks.push({ type: 'rule' })
      i++
    } else {
      // The first line is taken whatever it starts with, so one too deep to nest still moves on. The
      // lines stay apart, for a message to show as they were written. A brief's run together.
      i++
      const text = [line, ...take((l) => !isBlank(l) && !startsBlock(l))].join('\n')
      blocks.push({ type: 'paragraph', children: parseInline(text) })
    }
  }
  return blocks
}

const textOf = (nodes: Inline[]): string =>
  nodes.map((node) => ('text' in node ? node.text : textOf(node.children))).join('')

// The lines of text that blocks show, before any wrap. The source has more: blank lines, fences and
// where links go.
export const linesOf = (blocks: Block[]): string[] =>
  blocks.flatMap((node) => {
    switch (node.type) {
      case 'heading':
      case 'paragraph':
        return textOf(node.children).split('\n')
      case 'code':
        return node.text.split('\n')
      case 'quote':
        return linesOf(node.children)
      case 'list':
        return node.items.flatMap((item) => linesOf(item.children))
      case 'rule':
        return []
    }
  })

const inline = (nodes: Inline[]): TemplateResult[] =>
  nodes.map((node) => {
    switch (node.type) {
      case 'text':
        return html`${node.text}`
      case 'code':
        return html`<code>${node.text}</code>`
      case 'strong':
        return html`<strong>${inline(node.children)}</strong>`
      case 'em':
        return html`<em>${inline(node.children)}</em>`
      case 'link':
        return html`<a href=${node.href} rel="noopener noreferrer">${inline(node.children)}</a>`
    }
  })

// `level` is the heading level a body's top heading takes, so its outline sits inside the page's. A
// message has none, since its headings say nothing about the page.
function block(node: Block, level: number | null): TemplateResult {
  switch (node.type) {
    case 'heading':
      return level === null
        ? html`<p class="md-h">${inline(node.children)}</p>`
        : heading(level + node.depth - 1, inline(node.children), {
            className: `md-h md-h${node.depth}`,
          })
    case 'paragraph':
      return html`<p>${inline(node.children)}</p>`
    case 'list': {
      const items = node.items.map(
        ({ number, children }) =>
          html`<li value=${number ?? nothing}>${children.map((child) => block(child, level))}</li>`,
      )
      return node.ordered
        ? html`<ol>
            ${items}
          </ol>`
        : html`<ul>
            ${items}
          </ul>`
    }
    case 'quote':
      return html`<blockquote>${node.children.map((child) => block(child, level))}</blockquote>`
    case 'code':
      return html`<pre class="md-code"><code>${node.text}</code></pre>`
    case 'rule':
      return html`<hr />`
  }
}

// Parsed bodies by content hash. A reader redraws with every entry that arrives, and the bodies it
// shows change far less often than that.
const parsed = new Map<string, Block[]>()
const PARSED_MAX = 32

function parseCached(source: string, key: string | undefined): Block[] {
  if (key === undefined) return parse(source)
  const hit = parsed.get(key)
  if (hit) {
    // Most recently used goes last, so the first key is the one to drop.
    parsed.delete(key)
    parsed.set(key, hit)
    return hit
  }
  const blocks = parse(source)
  parsed.set(key, blocks)
  if (parsed.size > PARSED_MAX) parsed.delete(parsed.keys().next().value ?? key)
  return blocks
}

export const draw = (blocks: Block[], level: number | null): TemplateResult[] =>
  blocks.map((node) => block(node, level))

// `key` names the source, such as a write's content hash, so the same body isn't parsed twice.
export const markdown = (source: string, level = 1, key?: string): TemplateResult[] =>
  draw(parseCached(source, key), level)
