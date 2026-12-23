// What a card says, in the few words it has room for. Agents write in markdown and at length, so
// this takes the line that matters and drops its marks.
import { type Inline, parseInline } from '../markdown.ts'
import { titleOf } from '../model.ts'

// An address by itself, as GitHub writes one of its own or else without its scheme.
const named = (href: string) =>
  href
    .replace(/^https?:\/\/github\.com\/[^/]+\/([^/]+)\/(?:pull|issues)\/(\d+)$/, '$1#$2')
    .replace(/^https?:\/\/(?:www\.)?/, '')

const textOf = (nodes: Inline[]): string =>
  nodes
    .map((node) => {
      if ('text' in node) return node.text
      const text = textOf(node.children)
      return node.type === 'link' && text === node.href ? named(text) : text
    })
    .join('')

// No card shows more of a line than this, so no more of it is read.
const LINE = 600

export const plain = (line: string, most = LINE): string =>
  textOf(parseInline(line.slice(0, most))).trim()

// All of a task's title, for where there's room.
export const titleIn = (body: string | null): string => plain(titleOf(body), Infinity)

// The first web address near the start of a message. It's named by where it goes, since the words an
// agent gave the link could say anything.
export function linkIn(body: string | null): { href: string; name: string } | null {
  const text = body ?? ''
  // Cut between words, or an address could lose its end and lead somewhere else.
  const start = text.length > LINE ? text.slice(0, LINE).replace(/\S+$/, '') : text
  const find = (nodes: Inline[]): string | null => {
    for (const node of nodes) {
      if (node.type === 'link' && /^https?:/i.test(node.href)) return node.href
      const inside = 'children' in node ? find(node.children) : null
      if (inside) return inside
    }
    return null
  }
  const href = find(parseInline(start))
  return href ? { href, name: named(href) } : null
}

// A mark at the start of a line that says what the line is: a list item, a quote or a ticked box.
const LEAD = /^\s*(?:(?:[-*+]|\d+[.)]|>)\s+)*(?:\[[ x]\]\s+)?/i

// The first thing a message says, passing over headings, rules, tables and code.
export function gist(body: string | null): string {
  let heading = ''
  let fenced = false
  for (const line of (body ?? '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    else if (!fenced && /\S/.test(line) && !/^\s*(\||[-*_](\s*[-*_]){2,}\s*$)/.test(line)) {
      if (!/^#{1,6}\s/.test(line)) return plain(line.replace(LEAD, ''))
      heading ||= plain(line.replace(/^#+\s+/, ''))
    }
  }
  return heading
}

// Titles longer than this are sentences, and are cut where their first thought ends.
const TITLE = { least: 24, most: 120 }

export function headline(title: string): string {
  const text = plain(title)
  if (text.length <= TITLE.most) return text
  const start = text.slice(0, TITLE.most)
  for (const { index } of start.matchAll(/[.:;?!](?=\s)|\s[-–—(]/g)) {
    if (index >= TITLE.least)
      return start.slice(0, index + (/[?!]/.test(start.charAt(index)) ? 1 : 0))
  }
  return `${start.slice(0, start.lastIndexOf(' '))}…`
}
