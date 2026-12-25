import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import type { ZodType } from 'zod'
import type { Entry } from '../src/generated/types.gen.ts'
import * as schemas from '../src/generated/zod.gen.ts'
import {
  type EntryContent,
  GENESIS,
  hashEntry,
  instructions,
  blocksOf,
  needsOf,
  proseOf,
  resultOf,
  verifyChain,
} from '../src/index.ts'

const spec = parse(readFileSync(new URL('../openapi.yaml', import.meta.url), 'utf8'))

type Example = { at: string; schema: string; value: unknown }

// Every `example` sitting next to a `$ref` schema, wherever it is in the spec.
function examples(node: unknown, at = '#'): Example[] {
  if (!node || typeof node !== 'object') return []
  const found: Example[] = []
  const { schema, example } = node as { schema?: { $ref?: string }; example?: unknown }
  if (example !== undefined && schema?.$ref) {
    found.push({ at, schema: schema.$ref.replace('#/components/schemas/', ''), value: example })
  }
  for (const [key, child] of Object.entries(node)) found.push(...examples(child, `${at}/${key}`))
  return found
}

describe('spec examples', () => {
  const all = examples(spec)

  test('there are examples to check', () => {
    expect(all.length).toBeGreaterThan(8)
  })

  test.each(all)('$at matches $schema', ({ schema, value }) => {
    const zod = (schemas as Record<string, ZodType | undefined>)[`z${schema}`]
    if (!zod) throw new Error(`No generated schema z${schema}`)
    expect(zod.safeParse(value).error?.issues ?? []).toEqual([])
  })
})

describe('agent instructions', () => {
  test('a read link is only told about reads', () => {
    expect(instructions.r).not.toMatch(/^- `(POST|PUT|DELETE) /m)
    expect(instructions.r).not.toContain('## How to work here')
  })

  test('an append link can append but not write bodies or manage links', () => {
    expect(instructions.a).toContain('- `POST $URL/appends`')
    expect(instructions.a).not.toMatch(/^- `(PUT|DELETE) /m)
    expect(instructions.a).not.toContain('$URL/links')
  })

  test('a write link is told about every keyed request that agents make', () => {
    const forReaders = '/{tier}/{key}/push'
    const keyed = Object.keys(spec.paths).filter(
      (path) => path.startsWith('/{tier}/{key}') && path !== forReaders,
    )
    expect(instructions.w).not.toContain('$URL/push')
    for (const path of keyed) {
      expect(instructions.w).toContain(`$URL${path.slice('/{tier}/{key}'.length)}`)
    }
  })
})

describe('what a finished task came to', () => {
  test.each([
    ['the first line that says something', '\n\nRuns on 22. \n\nTwo jobs moved.', 'Runs on 22.'],
    [
      'a heading with the line after it',
      '## Summary\n\nRuns on 22.\nHow',
      '## Summary Runs on 22.',
    ],
    ['a single word with the line after it', 'Done.\r\nRuns on 22.\r\nHow', 'Done. Runs on 22.'],
    ['a single word that is all there is', 'Done.\n', 'Done.'],
    ['nothing', '', ''],
  ])('is %s', (_, body, result) => {
    expect(resultOf(body)).toBe(result)
  })

  test('is never cut in the middle of an emoji', () => {
    for (const before of [237, 238, 239]) {
      const result = resultOf(`${'x'.repeat(before)}🚀🚀🚀`)
      expect(result).toMatch(/^x+(🚀)?…$/u)
      expect(result.length).toBeLessThanOrEqual(240)
    }
  })
})

function entry(seq: number, body: string): EntryContent {
  return {
    seq,
    at: `2026-11-01T09:0${seq}:00.000Z`,
    path: 'queue.md',
    type: 'comment',
    author: 'codex@ci',
    ref: null,
    body,
    version: null,
    contentHash: null,
  }
}

async function chain(bodies: string[]): Promise<Entry[]> {
  const sealed: Entry[] = []
  let prev = GENESIS
  for (const [i, body] of bodies.entries()) {
    const content = entry(i + 1, body)
    // oxlint-disable-next-line no-await-in-loop -- each hash needs the previous one
    const hash = await hashEntry(prev, content)
    sealed.push({ ...content, prev, hash })
    prev = hash
  }
  return sealed
}

describe('hash chain', () => {
  // Computed independently from the canonical form in the spec. Other implementations rely on it.
  test('hashes match the canonical form in the spec', async () => {
    const [first] = await chain(['CI is green on Node 22.'])
    expect(first?.hash).toBe('7441643eedee7ede24fec9ee4520e341ec771f751ce9e6ff1b21dce8a4c2eda9')
  })

  test('an intact chain verifies to its head', async () => {
    const log = await chain(['one', 'two', 'three'])
    expect(await verifyChain(log)).toEqual({ ok: true, head: log[2]?.hash })
  })

  test('an edited body breaks the chain at that entry', async () => {
    const log = await chain(['one', 'two', 'three'])
    const tampered = log.map((e) => (e.seq === 2 ? { ...e, body: 'TWO' } : e))
    expect(await verifyChain(tampered)).toEqual({ ok: false, brokenAt: 2 })
  })

  test('a removed entry breaks the chain at the next one', async () => {
    const log = await chain(['one', 'two', 'three'])
    expect(await verifyChain([log[0], log[2]] as Entry[])).toEqual({ ok: false, brokenAt: 3 })
  })

  test('a redacted entry keeps the chain checkable', async () => {
    const log = await chain(['one', 'two', 'three'])
    const middle = log[1] as Entry
    const redacted = {
      seq: middle.seq,
      prev: middle.prev,
      hash: middle.hash,
      redacted: true as const,
    }
    expect(await verifyChain([log[0] as Entry, redacted, log[2] as Entry])).toMatchObject({
      ok: true,
    })
  })
})

describe('the tasks a task needs', () => {
  test('are named in a line of their own', () => {
    for (const [line, needs] of [
      ['Needs #3', [3]],
      ['needs #3, #14.', [3, 14]],
      ['Needs #3 and #4', [3, 4]],
      ['Needs #3, #4, and #5  ', [3, 4, 5]],
      ['Needs #3, #3', [3]],
      ['It needs #3', []],
      ['Needs #482 merged first', []],
      ['Needs a review', []],
    ] as const) {
      expect({ line, needs: needsOf(`Title\n\n${line}\nMore.`) }).toEqual({ line, needs })
    }
    // The first line is the title.
    expect(needsOf('Needs #3')).toEqual([])
  })

  test('include the later ones that block it', () => {
    const body = 'Title\nNeeds #3\nBlocks #7 and #8.\nIt blocks #9'
    expect({ needs: needsOf(body), blocks: blocksOf(body) }).toEqual({ needs: [3], blocks: [7, 8] })
    expect(proseOf(body)).toBe('Title\nIt blocks #9')
  })
})
