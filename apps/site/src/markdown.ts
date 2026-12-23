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
  | { type: 'table'; align: Align[]; head: Inline[][]; rows: Inline[][][] }
  | { type: 'code'; text: string }
  | { type: 'rule' }

type Align = 'left' | 'center' | 'right' | null

// An item's `number` is its own, in a list that has them, and `done` is whether its box is ticked, if
// it has one.
export type Item = { number: number | null; done: boolean | null; children: Block[] }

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
const ADDRESS = /\bhttps?:\/\/[\p{L}\p{N}[][^\s<>"`]*/uy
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

// Global so that `lastIndex` sets where each search starts. Every search sets it first.
const TICK = /`/g
// A star by itself, so *a **b** c* holds its strong text.
const STAR = /(?<!\*)\*(?!\*)/g
const CLOSE = /]/g
const STARS = /\*\*/g
// Underscores are in names too, so they mark text only from one edge of a word to another.
const UNDER = /(?<=[^\s_])_(?![\p{L}\p{N}_/]|\.\w)/gu
const UNDERS = /(?<=[^\s_])__(?![\p{L}\p{N}_/]|\.\w)/gu
// One that starts a word. Between two that would mark text, it means they're two names.
const OPENER = /(?<![\p{L}\p{N}_/.$])_(?=[^\s_])/gu
// Where a link goes, which can hold brackets in pairs, as Wikipedia's do.
const HREF = /((?:[^\s()]|\([^\s()]*\))+)\)/y

// Whether the stars at `i`, around the text from `from` to `to`, mark it. Stars are in patterns, sums
// and code as well, and all of `src/**/*.ts`, `*.log`, `2*3*4`, `count(*)` and `f(*a, **b)` has to
// stay as it was written.
function marks(text: string, i: number, from: number, to: number): boolean {
  const before = text[i - 1] === '*' ? text[i - 2] : text[i - 1]
  const first = text.charAt(from)
  if (/[A-Za-z0-9/]/.test(before ?? '') || /[\s,;:!?)\]}|=]/.test(first)) return false
  // After two stars a dot starts a file's name, as in **.env**. After one it's a pattern.
  if (first === '.' && from === i + 1) return false
  // A path can be in bold, as in **/etc/hosts**, but **/*.ts,**/*.js is two patterns.
  if (first === '/' && text[to + from - i] === '/') return false
  return !/[\s/(]/.test(text.charAt(to - 1))
}

// Whether an underscore at `i` starts something, and isn't inside a name or a path.
const opens = (text: string, i: number, from: number) =>
  !/[\p{L}\p{N}_/.$]/u.test(text.charAt(i - 1)) && /[^\s_]/.test(text.charAt(from))

// `code`, **strong**, *em*, __strong__, _em_, [label](href) and plain addresses, in one pass, and with
// only the stars and underscores that mark something. A regex would retry the rest of the text from
// every unclosed opener, which is quadratic. A link's own label holds no more links.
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
  const stars = finder(text, STARS)
  const under = finder(text, UNDER)
  const opener = finder(text, OPENER)
  const unders = finder(text, UNDERS)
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
      let end = stars(i + 2)
      // The first of three stars closes what the third of the opening ones opened.
      if (text[i + 2] === '*' && end !== -1 && text[end + 2] === '*') end++
      if (end > i + 2 && marks(text, i, i + 2, end)) {
        emit({ type: 'strong', children: parseInline(text.slice(i + 2, end), links) }, end + 2)
        continue
      }
    } else if (c === '*') {
      const end = star(i + 1)
      if (end !== -1 && marks(text, i, i + 1, end)) {
        emit({ type: 'em', children: parseInline(text.slice(i + 1, end), links) }, end + 1)
        continue
      }
    } else if (c === '_' && text[i + 1] === '_') {
      const end = opens(text, i, i + 2) ? unders(i + 2) : -1
      // A name such as __init__ is written that way.
      if (end !== -1 && /\W/.test(text.slice(i + 2, end))) {
        emit({ type: 'strong', children: parseInline(text.slice(i + 2, end), links) }, end + 2)
      } else i += 2
      continue
    } else if (c === '_') {
      const end = opens(text, i, i + 1) ? under(i + 1) : -1
      const another = opener(i + 1)
      if (end !== -1 && (another === -1 || another > end)) {
        emit({ type: 'em', children: parseInline(text.slice(i + 1, end), links) }, end + 1)
        continue
      }
    } else if (c === 'h') {
      ADDRESS.lastIndex = i
      const address = ADDRESS.exec(text)?.[0]
      if (address) {
        const end = i + lengthOf(address)
        const href = text.slice(i, end)
        if (links) emit({ type: 'link', href, children: [{ type: 'text', text: href }] }, end)
        else i = end
        continue
      }
    } else if (c === '[') {
      const labelEnd = close(i + 1)
      HREF.lastIndex = labelEnd + 2
      const href = labelEnd > i + 1 && text[labelEnd + 1] === '(' ? HREF.exec(text)?.[1] : undefined
      if (href) {
        const end = labelEnd + 2 + href.length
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
  return nodes
}

// `s` lets the last part match anything. Without it, a line that holds one of the separators `.` stops
// at would be tried again from every space before it.
const HEADING = /^(#{1,6})\s+(.*)$/s
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/s
const BOX = /^\[([ xX])\]\s+(?=\S)/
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

// A table's row as the text of its cells. `\|` is a bar inside one.
function cellsOf(line: string): string[] {
  const cells = line.trim().split(/(?<!\\)\|/)
  if (cells[0] === '') cells.shift()
  if (cells.at(-1) === '') cells.pop()
  return cells.map((cell) => cell.trim().replaceAll('\\|', '|'))
}

// How a table's columns line up, if `line` is the row of dashes under the names of as many columns.
function alignsOf(names: string, line: string): Align[] | null {
  if (!names.includes('|') || !line.includes('|') || !/^[\s|:-]+$/.test(line)) return null
  const dashes = cellsOf(line)
  if (dashes.length !== cellsOf(names).length) return null
  if (!dashes.every((cell) => /^:?-+:?$/.test(cell))) return null
  return dashes.map((cell) => {
    if (cell.endsWith(':')) return cell.startsWith(':') ? 'center' : 'right'
    return cell.startsWith(':') ? 'left' : null
  })
}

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
  const tableAt = (at: number) => alignsOf(lines[at] ?? '', lines[at + 1] ?? '')
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const align = startsBlock(line) ? null : tableAt(i)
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
        const box = ordered ? null : BOX.exec(next[4] ?? '')
        if (box) next[4] = next[4]?.slice(box[0].length) ?? ''
        items.push({
          number: ordered ? number : null,
          done: box ? box[1] !== ' ' : null,
          children: takeItem(next),
        })
        // A blank line between two items doesn't end their list.
        const after = skipBlank(i)
        next = ITEM.exec(lines[after] ?? '')
        if (next && isNumbered(next) === ordered) i = after
      }
      blocks.push({ type: 'list', ordered, items })
    } else if (line.startsWith('>') && depth < MAX_DEPTH) {
      const quoted = take((l) => l.startsWith('>')).map((l) => l.replace(/^>\s?/, ''))
      blocks.push({ type: 'quote', children: parse(quoted.join('\n'), depth + 1) })
    } else if (align) {
      i += 2
      const rows = take((l) => l.includes('|') && !startsBlock(l))
      const cells = (row: string) => cellsOf(row).map((cell) => parseInline(cell))
      blocks.push({ type: 'table', align, head: cells(line), rows: rows.map(cells) })
    } else if (RULE.test(line)) {
      blocks.push({ type: 'rule' })
      i++
    } else {
      // The first line is taken whatever it starts with, so one too deep to nest still moves on. The
      // lines stay apart, for a message to show as they were written. A brief's run together.
      i++
      const text = [line, ...take((l) => !isBlank(l) && !startsBlock(l) && !tableAt(i))].join('\n')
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
      case 'table':
        return [node.head, ...node.rows].map((row) => row.map(textOf).join(' '))
      case 'rule':
        return []
    }
  })

// The numbers of log entries that text names, as in "task #4" or "entries #43 and #44". A number on its
// own isn't one, since agents write about pull requests and issues too.
const NAMED = /\b(?:tasks?|entry|entries) #\d+(?:(?:,? (?:and|or)|,) #\d+)*/gi

export const numbersIn = (text: string): Array<{ at: number; name: string }> =>
  Array.from(text.matchAll(NAMED)).flatMap((run) =>
    Array.from(run[0].matchAll(/#\d+/g), (number) => ({
      at: run.index + number.index,
      name: number[0],
    })),
  )

// Draws an entry's name, such as "#43", as a way to it, or returns null when there's no such entry.
export type Refer = (seq: number, name: string) => TemplateResult | null

const seqOf = (name: string) => Number(name.slice(1))

function words(text: string, refer: Refer | undefined): TemplateResult {
  const parts: unknown[] = []
  let from = 0
  for (const { at, name } of refer ? numbersIn(text) : []) {
    const drawn = refer?.(seqOf(name), name)
    if (!drawn) continue
    parts.push(text.slice(from, at), drawn)
    from = at + name.length
  }
  return html`${parts}${text.slice(from)}`
}

// An entry's name in code, as in "entry `#43`", is still its name.
const isNamed = (code: string, before: Inline | undefined) =>
  /^#\d+$/.test(code) && before?.type === 'text' && /\b(?:task|entry) $/i.test(before.text)

const inline = (nodes: Inline[], refer?: Refer): TemplateResult[] =>
  nodes.map((node, i) => {
    switch (node.type) {
      case 'text':
        return words(node.text, refer)
      case 'code': {
        const drawn = isNamed(node.text, nodes[i - 1]) ? refer?.(seqOf(node.text), node.text) : null
        return drawn ?? html`<code>${node.text}</code>`
      }
      case 'strong':
        return html`<strong>${inline(node.children, refer)}</strong>`
      case 'em':
        return html`<em>${inline(node.children, refer)}</em>`
      case 'link':
        return html`<a href=${node.href} rel="noopener noreferrer">${inline(node.children)}</a>`
    }
  })

const box = (done: boolean) =>
  html`<span class="md-box" ?data-done=${done}
    ><span class="visually-hidden">${done ? 'Done: ' : 'To do: '}</span></span
  >`

// `level` is the heading level a body's top heading takes, so its outline sits inside the page's. A
// message has none, since its headings say nothing about the page.
function block(node: Block, level: number | null, refer?: Refer): TemplateResult {
  switch (node.type) {
    case 'heading':
      return level === null
        ? html`<p class="md-h">${inline(node.children, refer)}</p>`
        : heading(level + node.depth - 1, inline(node.children, refer), {
            className: `md-h md-h${node.depth}`,
          })
    case 'paragraph':
      return html`<p>${inline(node.children, refer)}</p>`
    case 'list': {
      const items = node.items.map(
        ({ number, done, children }) =>
          html`<li value=${number ?? nothing} class=${done === null ? nothing : 'md-task'}>
            ${done === null ? nothing : box(done)}${children.map((child) => block(child, level, refer))}
          </li>`,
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
      return html`<blockquote>
        ${node.children.map((child) => block(child, level, refer))}
      </blockquote>`
    case 'table': {
      // Set through a class, since the content security policy allows no `style` attribute.
      const side = (column: number) => {
        const align = node.align[column]
        return align ? `is-${align}` : nothing
      }
      // It scrolls when it's wider than its column, so the keyboard has to reach it.
      return html`<div class="md-table" role="group" aria-label="Table" tabindex="0">
        <table>
          <thead>
            <tr>
              ${node.head.map((cell, n) => html`<th scope="col" class=${side(n)}>${inline(cell, refer)}</th>`)}
            </tr>
          </thead>
          <tbody>
            ${node.rows.map(
              (row) =>
                html`<tr>
                  ${row.map((cell, n) => html`<td class=${side(n)}>${inline(cell, refer)}</td>`)}
                </tr>`,
            )}
          </tbody>
        </table>
      </div>`
    }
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

export const draw = (blocks: Block[], level: number | null, refer?: Refer): TemplateResult[] =>
  blocks.map((node) => block(node, level, refer))

// `key` names the source, such as a write's content hash, so the same body isn't parsed twice.
export const markdown = (source: string, level = 1, key?: string): TemplateResult[] =>
  draw(parseCached(source, key), level)
