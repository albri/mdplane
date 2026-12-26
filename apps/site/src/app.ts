// The reader as a whole page, for /demo and for capability links.
import { $, initTheme } from './dom.ts'
import { Page } from './reader/page.ts'
import { Reader, type ReaderOptions } from './reader/reader.ts'

export function mountApp(options: Pick<ReaderOptions, 'onPick'> = {}): Reader {
  initTheme()
  const root = $('#reader')
  const page = new Page(root, $('.brand', root), $('#theme-btn', root))
  // The page comes with the reader's frame drawn empty, which the reader now draws itself.
  root.replaceChildren()
  return new Reader(root, { ...options, page })
}
