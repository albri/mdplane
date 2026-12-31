// The reader as a whole page, for /demo and for capability links.
import { $, initTheme } from './dom.ts'
import { PageReader } from './reader/page.ts'
import type { ReaderOptions } from './reader/reader.ts'

export function mountApp(options: Pick<ReaderOptions, 'onPick'> = {}): PageReader {
  initTheme()
  const root = $('#reader')
  const page = { home: $('.brand', root), theme: $('#theme-btn', root) }
  // The page comes with the reader's frame drawn empty, which the reader now draws itself.
  root.replaceChildren()
  return new PageReader(root, page, options)
}
