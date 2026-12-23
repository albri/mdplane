import { describe, expect, test } from 'vitest'
import { linesOf, numbersIn, parse, parseInline } from '../src/markdown.ts'

const text = (t: string) => [{ type: 'text', text: t }]
const paragraph = (t: string) => ({ type: 'paragraph', children: text(t) })
const code = (t: string) => ({ type: 'code', text: t })
const strong = (...children: unknown[]) => ({ type: 'strong', children })
const em = (...children: unknown[]) => ({ type: 'em', children })
const address = (href: string) => ({ type: 'link', href, children: text(href) })
const bullets = (...items: unknown[][]) => ({
  type: 'list',
  ordered: false,
  items: items.map((children) => ({ number: null, done: null, children })),
})
const numbered = (items: Record<number, unknown[]>) => ({
  type: 'list',
  ordered: true,
  items: Object.entries(items).map(([n, children]) => ({
    number: Number(n),
    done: null,
    children,
  })),
})

// Anyone with an append or write link writes text that other links' holders read. The renderer only
// ever makes markup from these nodes, and lit-html escapes every string in them, so the parser is
// where the rules live.
describe('the markdown parser', () => {
  test('keeps HTML as text', () => {
    expect(parse('<script>alert(1)</script> <img src=x onerror=alert(1)>')).toEqual([
      {
        type: 'paragraph',
        children: [
          { type: 'text', text: '<script>alert(1)</script> <img src=x onerror=alert(1)>' },
        ],
      },
    ])
  })

  // `.` stops at a line separator, so each of these once took time that grew with the square of the
  // spaces: minutes, for a brief as long as one can be.
  test('takes no longer over a line made to be slow', () => {
    const spaces = ' '.repeat(200_000)
    const start = performance.now()
    for (const mark of ['#', '-', '1.']) parse(`${mark} ${spaces}x\u2028y`)
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('only links to http, https and same-site targets', () => {
    for (const href of ['https://example.com/a?b=1&c=2', 'http://example.com', '/r/x', '#tasks']) {
      expect(parseInline(`[x](${href})`)).toEqual([
        { type: 'link', href, children: [{ type: 'text', text: 'x' }] },
      ])
    }
    for (const href of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,x',
      'vbscript:x',
      '//evil.example',
      '/\\evil.example',
      '&#106;avascript:alert(1)',
    ]) {
      expect(parseInline(`[x](${href})`)).toEqual([{ type: 'text', text: `[x](${href})` }])
    }
  })

  test('keeps code spans literal', () => {
    expect(parseInline('`**not bold**` and **bold** and *em*')).toEqual([
      { type: 'code', text: '**not bold**' },
      { type: 'text', text: ' and ' },
      { type: 'strong', children: [{ type: 'text', text: 'bold' }] },
      { type: 'text', text: ' and ' },
      { type: 'em', children: [{ type: 'text', text: 'em' }] },
    ])
  })

  // A body can be 256 KB, and the reader parses it on the main thread. Openers that never close
  // used to cost a scan of the rest of the text each, which froze the page for over a minute.
  test('parses a hostile 256 KB body in linear time', () => {
    const size = 256 * 1024
    // Quadratic took over a minute; linear takes a few milliseconds.
    const inline = [
      '[',
      '[a',
      '[a](',
      '[a](/',
      '`',
      '*',
      '**a',
      '***a',
      '_a ',
      '__a ',
      '[a](x',
      '[a]((b)',
      'https://',
      'https://a)',
      'https://a ',
    ]
    const blocks = [
      '>',
      '- ',
      '1. ',
      '- \n\n',
      '|',
      'a|b\n',
      'a|b\n-|-\n',
      ' - a\n',
      '```\n',
      '```a`\n',
    ]
    const slow = [...inline, ...blocks].filter((opener) => {
      const started = performance.now()
      parse(opener.repeat(Math.floor(size / opener.length)))
      return performance.now() - started > 500
    })
    expect(slow).toEqual([])
  })

  test('reads quotes too deep to nest as text', () => {
    const blocks = parse('>'.repeat(20))
    let depth = 0
    let node = blocks[0]
    while (node?.type === 'quote') {
      depth++
      node = node.children[0]
    }
    expect(depth).toBe(8)
    expect(node).toEqual({ type: 'paragraph', children: text('>'.repeat(12)) })
  })

  test('reads unclosed and refused markup as the text it is', () => {
    expect(parseInline('[a] [b](/x) **c `e')).toEqual([
      { type: 'text', text: '[a] ' },
      { type: 'link', href: '/x', children: text('b') },
      { type: 'text', text: ' **c `e' },
    ])
    expect(parseInline('[x](javascript:y) [z](/ok)')).toEqual([
      { type: 'text', text: '[x](javascript:y) ' },
      { type: 'link', href: '/ok', children: text('z') },
    ])
  })

  test('reads the structures briefs use', () => {
    expect(
      parse(
        '# Title\n## Rules\n\nIntro\nwraps.\n\n- one\n- two\n\n1. first\n\n```\ncode <x>\n```\n\n> quoted\n\n---',
      ),
    ).toEqual([
      { type: 'heading', depth: 1, children: text('Title') },
      { type: 'heading', depth: 2, children: text('Rules') },
      paragraph('Intro\nwraps.'),
      bullets([paragraph('one')], [paragraph('two')]),
      numbered({ 1: [paragraph('first')] }),
      code('code <x>'),
      { type: 'quote', children: [paragraph('quoted')] },
      { type: 'rule' },
    ])
  })

  test('keeps what an item holds inside it, and code as it was set out', () => {
    expect(
      parse(
        '1. Add:\n\n  ```yaml\n  jobs:\n    build:\n  ```\n\n2. Run it\n   twice:\n   - on Linux\n   - on macOS\n',
      ),
    ).toEqual([
      numbered({
        1: [paragraph('Add:'), code('jobs:\n  build:')],
        2: [paragraph('Run it\ntwice:'), bullets([paragraph('on Linux')], [paragraph('on macOS')])],
      }),
    ])
    expect(parse('- Add:\n\t```make\n\tall:\n\t\tcmd\n\t```')).toEqual([
      bullets([paragraph('Add:'), code('all:\n\tcmd')]),
    ])
  })

  // "2. passes, 5. fails" says something else once 5 reads as 3.
  test('numbers items as they were written', () => {
    expect(parse('2. passes\n5. fails\n\nLater:\n\n6. passes')).toEqual([
      numbered({ 2: [paragraph('passes')], 5: [paragraph('fails')] }),
      paragraph('Later:'),
      numbered({ 6: [paragraph('passes')] }),
    ])
    const { items } = parse('3. c\n2. b\n1. a')[0] as { items: { number: number }[] }
    expect(items.map(({ number }) => number)).toEqual([3, 2, 1])
    // Some lists leave the counting to whatever shows them.
    expect(parse('1. a\n1. b')).toEqual([numbered({ 1: [paragraph('a')], 2: [paragraph('b')] })])
  })

  // An agent's message has to say what the agent wrote. Read as emphasis, these lose their stars.
  test('leaves the stars in patterns, sums and code alone', () => {
    for (const line of [
      'Skips **/node_modules/** and src/**/*.ts',
      'Deleted *.log and *.tmp',
      'So 2*3*4 = 24 and 2**3**4 is more',
      'count(*) was 9, now count(*) is 12',
      'def f(*args, **kwargs), then f(**a) and f(**b)',
    ]) {
      expect(parseInline(line)).toEqual(text(line))
    }
    expect(parseInline('**/etc/hosts**')).toEqual([
      { type: 'strong', children: text('/etc/hosts') },
    ])
    expect(parseInline('**.env** and (*new*)')).toEqual([
      { type: 'strong', children: text('.env') },
      ...text(' and ('),
      { type: 'em', children: text('new') },
      ...text(')'),
    ])
  })

  test('reads emphasis inside emphasis, and underscores only around words', () => {
    expect(parseInline('**a *b* c**')).toEqual([
      strong(...text('a '), em(...text('b')), ...text(' c')),
    ])
    expect(parseInline('*a **b** c*')).toEqual([
      em(...text('a '), strong(...text('b')), ...text(' c')),
    ])
    expect(parseInline('***a***')).toEqual([strong(em(...text('a')))])
    expect(parseInline('_a b_c_, __d e__')).toEqual([
      em(...text('a b_c')),
      ...text(', '),
      strong(...text('d e')),
    ])
    for (const line of [
      'snake_case_name, __init__ and _id',
      'src/_drafts_/a and (**/*.ts,**/*.js)',
      '_layout_.tsx',
      '$_a_',
    ]) {
      expect(parseInline(line)).toEqual(text(line))
    }
    // Two names, and not one phrase between them.
    expect(parseInline('_layout.tsx and _app_')).toEqual([
      ...text('_layout.tsx and '),
      em(...text('app')),
    ])
    expect(parseInline('https://x.dev/?a=_b_&c=*d*e')).toEqual([
      address('https://x.dev/?a=_b_&c=*d*e'),
    ])
  })

  test('keeps the brackets in where a link goes', () => {
    expect(parseInline('([a](https://x.dev/b_(c)))')).toEqual([
      ...text('('),
      { type: 'link', href: 'https://x.dev/b_(c)', children: text('a') },
      ...text(')'),
    ])
  })

  test('reads the boxes in a list of tasks', () => {
    expect(parse('- [x] a\n- [ ] b\n- [y] c')).toEqual([
      {
        type: 'list',
        ordered: false,
        items: [
          { number: null, done: true, children: [paragraph('a')] },
          { number: null, done: false, children: [paragraph('b')] },
          { number: null, done: null, children: [paragraph('[y] c')] },
        ],
      },
    ])
  })

  test('reads a table, and keeps every cell', () => {
    const table =
      'Results:\n| Test | ms |\n|:--|--:|\n| **a** \\| b | 1 |\n| c | 2 | extra |\n| d |\nAfter.'
    expect(parse(table)).toEqual([
      paragraph('Results:'),
      {
        type: 'table',
        align: ['left', 'right'],
        head: [text('Test'), text('ms')],
        rows: [
          [[{ type: 'strong', children: text('a') }, ...text(' | b')], text('1')],
          [text('c'), text('2'), text('extra')],
          [text('d')],
        ],
      },
      paragraph('After.'),
    ])
    expect(linesOf(parse(table))).toHaveLength(6)
    for (const line of ['ls | wc\n---', 'a | b\n- | - | -', 'a || b']) {
      expect(parse(line)).not.toContainEqual(expect.objectContaining({ type: 'table' }))
    }
  })

  test('counts the lines it shows, not the ones in the source', () => {
    const source =
      '## Done\n\n- a\n- [b](/long/address)\n\n---\n\n```sh\nls\npwd\n```\n\n> one\n> two'
    expect(linesOf(parse(source))).toEqual(['Done', 'a', 'b', 'ls', 'pwd', 'one', 'two'])
  })

  test('takes a fence for code only when it is on a line of its own', () => {
    expect(parse('```npm ci``` first.\nThen deploy.')).toMatchObject([{ type: 'paragraph' }])
    expect(parse('````md\n```sh\nls\n```\n````\nAfter.')).toEqual([
      code('```sh\nls\n```'),
      paragraph('After.'),
    ])
  })

  test('links an address, without what ends the sentence it is in', () => {
    expect(
      parseInline('PR: https://x.dev/a/482. (See https://x.dev/b_(c)), **https://x.dev/d**'),
    ).toEqual([
      ...text('PR: '),
      address('https://x.dev/a/482'),
      ...text('. (See '),
      address('https://x.dev/b_(c)'),
      ...text('), '),
      { type: 'strong', children: [address('https://x.dev/d')] },
    ])
    for (const line of ['javascript://x.dev/%0aalert(1)', 'https://…', 'ahttps://x.dev']) {
      expect(parseInline(line)).toEqual(text(line))
    }
    expect(parseInline('`https://x.dev`')).toEqual([code('https://x.dev')])
    // The label can't lead somewhere other than the link it's in.
    expect(parseInline('[https://x.dev](/y)')).toEqual([
      { type: 'link', href: '/y', children: text('https://x.dev') },
    ])
  })
})

const names = (line: string) => numbersIn(line).map(({ name }) => name)

test('a number is an entry only when the text says so', () => {
  expect(names('See entry #43, then task #4.')).toEqual(['#43', '#4'])
  expect(names('Tasks #3, #4 and #5, or entries #6, and #7')).toEqual([
    '#3',
    '#4',
    '#5',
    '#6',
    '#7',
  ])
  // Pull requests and issues, which agents write about all the time.
  expect(names('Merge #10, #8 and Helm #1507. PR #12 closes issue #9.')).toEqual([])
  expect(names('After task #4, merge #10. subtask #2')).toEqual(['#4'])
  const line = 'See entry #43.'
  expect(numbersIn(line).map(({ at }) => line.slice(at))).toEqual(['#43.'])
})
