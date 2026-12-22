import { describe, expect, test } from 'vitest'
import { agentInstructions, fileView, highlight, reflow } from '../src/agent-view.ts'
import { sampleSession } from '../src/sample.ts'

// The text a browser would show for some HTML.
const shown = (html: string) =>
  html
    .split(/<[^>]*>/)
    .join('')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')

describe('what agents read, as the page shows it', () => {
  test('is the same text, with only its colours added', async () => {
    const sample = await sampleSession()
    for (const text of [fileView(sample), reflow(agentInstructions(sample))]) {
      expect(shown(highlight(text))).toBe(text)
    }
  })

  test('is escaped wherever it falls', () => {
    const line = '- #2 09:01 UTC <b>&, comment: <script>'
    for (const text of [line, '- <i>', '## <i>', '<i>']) {
      expect(highlight(text)).not.toMatch(/<(?!\/?span)/)
      expect(shown(highlight(text))).toBe(text)
    }
  })
})
