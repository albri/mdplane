import { RuleTester } from 'oxlint/plugins-dev'
import { describe, it } from 'vitest'
import { rules } from '../lint/design.ts'

RuleTester.describe = describe
RuleTester.it = it

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } })
const icon = (line: string) =>
  `svg\`<svg viewBox="0 0 16 16"><path stroke-width="${line}" /></svg>\``

tester.run('colours-have-names', rules['colours-have-names'], {
  valid: ["'var(--ask)'", "'See #123 and #456789a'", 'const c = `rgb(${red} ${green} ${blue})`'],
  invalid: [
    { code: "'#ff0000'", errors: 1 },
    { code: 'html`<path fill="#FFFFFF80" />`', errors: 1 },
    { code: "'1px solid rgb(0 0 0 / 20%)'", errors: 1 },
  ],
})
tester.run('styles-in-stylesheets', rules['styles-in-stylesheets'], {
  valid: ['html`<p class="style">data-style=</p>`', '\'<p style="color: red">\''],
  invalid: [{ code: 'html`<p class=${name} style="color: red"></p>`', errors: 1 }],
})
tester.run('icons-share-a-line', rules['icons-share-a-line'], {
  valid: [icon('1.6'), 'svg`<svg viewBox="0 0 90 90"><path stroke-width="3" /></svg>`'],
  invalid: [{ code: icon('2'), errors: 1 }],
})
tester.run('plain-words', rules['plain-words'], {
  valid: ['html`<p>All done. ${n} left</p><!-- wow! -->`', 'html`<b ?hidden=${!open}>#1</b>`'],
  invalid: [
    { code: 'html`<p>All done!</p>`', errors: 1 },
    { code: 'html`<p>Shipped 🚀</p>`', errors: 1 },
  ],
})
