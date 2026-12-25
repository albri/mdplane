import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { type Entry, LEASE_MS, verifyChain } from '@mdplane/contract/core'
import { fileView } from '../src/agent-view.ts'
import { Model } from '../src/model.ts'
import { sampleSession } from '../src/sample.ts'

const page = readFileSync(new URL('../src/pages/index.html', import.meta.url), 'utf8')

// A task's timeline on the landing page: each stop's time and its words.
function timeline(task: number) {
  const list = new RegExp(`<ol class="timeline" data-task="${task}">([\\s\\S]*?)</ol>`).exec(page)
  return [...(list?.[1] ?? '').matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map(([, stop = '']) => ({
    time: /<time datetime="([^"]+)"/.exec(stop)?.[1],
    text: stop
      .replaceAll(/<[^>]+>/g, ' ')
      .replaceAll(/\s+/g, ' ')
      .trim(),
  }))
}

function need<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`The sample has no ${what}`)
  return value
}

// Whatever its holder posts on a task holds it for as long again.
const leaseEnd = (entry: Entry) => Date.parse(entry.at) + LEASE_MS
const hm = (time: number | string) => new Date(time).toISOString().slice(11, 16)

// The landing page describes the sample in words and figures, so they have to stay true of it.
describe('the sample session', async () => {
  const sample = await sampleSession()
  const model = new Model(sample.log)
  // A task, its own entry and everything said about it since.
  const story = (seq: number) => {
    const task = need(model.task(seq) ?? undefined, `task #${seq}`)
    const [entry, ...kids] = task.thread
    return { task, entry: need(entry, `entry #${seq}`), kids }
  }

  test('is a valid chain', async () => {
    expect(await verifyChain(sample.log)).toMatchObject({ ok: true })
  })

  test('matches the timeline of task #2', () => {
    const { entry, kids, task } = story(2)
    expect(kids.map((k) => `${k.type} ${k.author}`)).toEqual([
      'claim codex@ci',
      'comment codex@ci',
      'claim codex@ci',
      'response codex@ci',
    ])
    const [claim, progress, renewal, response] = kids
    // The rejected claim never reaches the log; the claim the agent made instead says why.
    const instead = need(
      sample.log.find((e) => e.author === 'opencode@vps' && e.body?.includes('holds #2')),
      'claim that mentions #2 being held',
    )
    const stops = timeline(2)
    expect(stops.map((s) => s.time)).toEqual(
      [entry, claim, instead, progress, renewal, response].map((e) => hm(need(e, 'entry').at)),
    )
    expect(stops[0]?.text).toContain(`${entry.author} adds the task`)
    const held = leaseEnd(need(claim, 'claim'))
    expect(stops[1]?.text).toContain(`until ${hm(held)}`)
    expect(stops[2]?.text).toContain(`wait ${(held - Date.parse(instead.at)) / 60_000} minutes`)
    expect(stops[2]?.text).toContain(`task #${instead.ref}`)
    expect(stops[3]?.text).toContain(`until ${hm(leaseEnd(need(progress, 'comment')))}`)
    expect(stops[4]?.text).toContain(`until ${hm(leaseEnd(need(renewal, 'renewal')))}`)
    expect(task.status).toBe('done')
    expect(stops.at(-1)?.text).toContain('Done')
  })

  test('matches the timeline of task #5', () => {
    const { entry, kids, task } = story(5)
    expect(kids.map((k) => `${k.type} ${k.author}`)).toEqual([
      'claim gemini@desktop',
      'lapse mdplane',
      'claim claude@laptop',
      'comment claude@laptop',
    ])
    const [quiet, over, taken, progress] = kids
    const lapse = leaseEnd(need(quiet, 'claim'))
    expect(Date.parse(need(over, 'lapse').at)).toBe(lapse)
    expect(Date.parse(need(taken, 'second claim').at)).toBeGreaterThan(lapse)
    const stops = timeline(5)
    expect(stops.map((s) => s.time)).toEqual([
      hm(entry.at),
      hm(need(quiet, 'claim').at),
      hm(lapse),
      hm(need(taken, 'second claim').at),
      hm(need(progress, 'comment').at),
    ])
    expect(stops[0]?.text).toContain(`${entry.author} adds the task`)
    expect(stops[1]?.text).toContain(`until ${hm(lapse)}`)
    expect(task.status).toBe('claimed')
    expect(stops.at(-1)?.text).toContain('In progress')
    // What an agent gets says the same.
    const until = hm(leaseEnd(need(progress, 'comment')))
    expect(fileView(sample)).toContain(`#5 claimed by claude@laptop until ${until} UTC`)
  })

  test('has the entry the chain demo edits', () => {
    expect(sample.log[15]?.body).toContain('CI is green')
  })
})
