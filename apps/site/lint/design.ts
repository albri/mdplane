// The design rules for the templates, as Oxlint rules (`design/*` in .oxlintrc.json). The ones for the
// styles are in stylelint.config.ts. Where something has to differ, say why on the line above it:
//   // oxlint-disable-next-line design/colours-have-names -- the reason
import type { RuleTester } from 'oxlint/plugins-dev'

type Rule = Parameters<RuleTester['run']>[1]
type Report = Parameters<Parameters<NonNullable<Rule['create']>>[0]['report']>[0]
type Ranged = NonNullable<Report['node']>

const COLOUR = /#[0-9a-f]{6}(?:[0-9a-f]{2})?\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(\s*\d/i
const ICON_LINE = '1.6'

// Reports what a template for the page gets wrong. `find` is given its markup, with a gap wherever a
// value goes.
const templateRule = (description: string, find: (markup: string) => string | null): Rule => ({
  meta: { type: 'problem', docs: { description }, schema: [] },
  create: (context) => ({
    TaggedTemplateExpression(node) {
      const { tag, quasi } = node
      if (tag.type !== 'Identifier' || !['html', 'svg'].includes(tag.name)) return
      const message = find(quasi.quasis.map(({ value }) => value.raw).join(' '))
      if (message) context.report({ node: tag, message })
    },
  }),
})

const wordsOf = (markup: string) => markup.replaceAll(/<!--.*?-->|<[^>]*>/gs, ' ')

export const rules = {
  'colours-have-names': {
    meta: {
      type: 'problem',
      docs: { description: 'A colour has a name in tokens.css, for day and for night.' },
      schema: [],
    },
    create(context) {
      const check = (node: Ranged, text: unknown) => {
        const colour = typeof text === 'string' ? COLOUR.exec(text)?.[0] : undefined
        if (!colour) return
        const message = `${colour} is the same by day and by night. Give the colour a name in tokens.css and use that.`
        context.report({ node, message })
      }
      return {
        Literal: (node) => check(node, node.value),
        TemplateElement: (node) => check(node, node.value.raw),
      }
    },
  },

  'styles-in-stylesheets': templateRule(
    'A template has no style attribute, which the content security policy would drop.',
    (markup) =>
      /\sstyle\s*=/.test(markup)
        ? 'Browsers drop a style attribute here. Use a class, or cssProps() for a value that changes.'
        : null,
  ),

  'icons-share-a-line': templateRule(
    `An icon is 16 by 16 with a line of ${ICON_LINE}, so they look like one set.`,
    (markup) => {
      const width = /viewBox="0 0 16 16"/.test(markup) && /stroke-width="([^"]*)"/.exec(markup)?.[1]
      return width && width !== ICON_LINE
        ? `An icon's line is ${ICON_LINE}, not ${width}, so it matches the others.`
        : null
    },
  ),

  'plain-words': templateRule('The product never shouts or decorates.', (markup) => {
    const mark = /\w!(?=\s|$)|\p{Emoji_Presentation}/u.exec(wordsOf(markup))?.[0]
    return mark ? `“${mark}”: say what happened, with no exclamation mark or emoji.` : null
  }),
} satisfies Record<string, Rule>

export default { meta: { name: 'design' }, rules }
