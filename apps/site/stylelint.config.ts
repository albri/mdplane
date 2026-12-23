// The design rules for the styles. Oxlint reads only scripts, so its own (lint/design.ts) cover the
// templates. Every rule is one of Stylelint's own. Where something has to differ, say why above it:
//   /* stylelint-disable-next-line declaration-property-value-disallowed-list -- the reason */
import type { Config } from 'stylelint'

const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/i
const TIME = /\b(?!0m?s)[\d.]+m?s\b/
// 1px, 2px and even steps up to 20px, then every 4px.
const OFF_SCALE =
  /(?<![\w.#])(?!(?:0|1|2|4|6|8|10|12|14|16|18|20|(?:\d*[02468])?[048]|\d*[13579][26])px)[\d.]+px/

const say = (value: string, instead: string) => `${value}: ${instead}`

export default {
  referenceFiles: ['src/styles/*.css'],
  reportDescriptionlessDisables: true,
  reportNeedlessDisables: true,
  reportUnscopedDisables: true,
  rules: {
    'no-unknown-custom-properties': true,
    'color-named': ['never', { ignoreProperties: [/^mask/, /^--/] }],
    'declaration-property-value-disallowed-list': [
      {
        // A surface may give a colour's name another value, so names are left out.
        '/^(?!--)/': [COLOUR],
        '/^(?:transition|animation)/': [TIME],
        '/^(?:padding|margin|gap|row-gap|column-gap)/': [OFF_SCALE],
        'text-transform': ['uppercase', 'capitalize'],
      },
      {
        message: (property: string, value: string) =>
          /^(?:transition|animation)/.test(property)
            ? say(value, 'things take --t-quick to change and --t-move to move.')
            : property === 'text-transform'
              ? say(value, 'words are in sentence case.')
              : COLOUR.test(value)
                ? say(value, 'give the colour a name in tokens.css, for day and for night.')
                : say(value, 'gaps are 1px, an even number up to 20px, or a multiple of 4px.'),
      },
    ],
    'declaration-property-value-allowed-list': [
      {
        'font-size': [/^var\(--text-[a-z]+\)$/, /^[\d.]+em$/, 'inherit'],
        font: [/\bvar\(--text-[a-z]+\)/, /\s[\d.]+em\s/, 'inherit'],
        'font-weight': ['400', '500', '600', '650', 'inherit'],
        '/^border-.*radius$/': [/^(?:var\(--radius-[a-z]+\)\s*|0\s*)+$/, '50%', 'inherit'],
        'box-shadow': ['var(--shadow-lift)', 'none'],
      },
      {
        message: (property: string, value: string) =>
          say(value, `${property} takes one of the values named in tokens.css.`),
      },
    ],
  },
  overrides: [
    {
      // A font file holds a range of weights.
      files: ['src/styles/fonts.css'],
      rules: { 'declaration-property-value-allowed-list': null },
    },
    {
      // Lettering in a drawing is measured in the drawing's own units.
      files: ['src/styles/figures.css'],
      rules: {
        'declaration-property-value-allowed-list': [{ 'font-weight': ['400', '600', '650'] }],
      },
    },
  ],
} satisfies Config
