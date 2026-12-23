import { verifyChain } from '@mdplane/contract/core'
import { expect, test } from 'vitest'
import { Crew } from '../src/crew.ts'
import type { Log } from '../src/log.ts'
import { askedIn, isEntry, Model, needsAnswer } from '../src/model.ts'
import { jobOf } from '../src/job.ts'
import { PLACES } from '../src/hero.ts'

type Entries = Log['entries']

// Plays the session until nobody can go on without an answer.
async function playOn(crew: Crew, model: Model): Promise<Entries> {
  const played: Entries = []
  // oxlint-disable-next-line no-await-in-loop -- one entry follows another
  for (let entry = await crew.next(); entry; entry = await crew.next()) {
    model.add(entry)
    played.push(entry)
  }
  return played
}

async function opened(): Promise<{ crew: Crew; model: Model }> {
  const crew = new Crew()
  await crew.plan()
  return { crew, model: new Model(crew.session(undefined).log) }
}

test('the agents keep to the rules that real ones are given', async () => {
  const { crew, model } = await opened()
  // What each agent held as it claimed a task, and where that task was.
  const claims: Array<[holding: number | null, status: string | undefined]> = []
  // Whether what an agent says about a task comes while its claim still holds.
  const others: boolean[] = []
  // oxlint-disable-next-line no-await-in-loop -- one entry follows another
  for (let entry = await crew.next(); entry; entry = await crew.next()) {
    const { type, author, ref } = entry
    if (type === 'claim') {
      const holding = model.agents().find(({ name }) => name === author)?.task ?? null
      claims.push([holding?.seq ?? null, model.task(ref ?? 0)?.status])
    } else if (type !== 'task') {
      others.push(model.task(ref ?? 0)?.holder === author)
    }
    model.add(entry)
  }
  // One task each, and only one that waits for nothing.
  expect(claims.length).toBeGreaterThan(15)
  expect(claims).toEqual(claims.map(() => [null, 'open']))
  expect(others).not.toContain(false)
  expect(model.agents().every(({ task }) => task === null)).toBe(true)
})

test('they stop for people, and answers see the job through to its end', async () => {
  const { crew, model } = await opened()
  await playOn(crew, model)
  const asked: string[] = []
  for (let ask = model.tasks().find(needsAnswer); ask; ask = model.tasks().find(needsAnswer)) {
    asked.push(askedIn(ask).question?.who ?? '')
    const answer = await crew.answer(ask, 'Jodie', 'Yes.')
    if (!answer) throw new Error('The answer was not taken')
    model.add(answer)
    await playOn(crew, model)
  }
  expect(asked.toSorted()).toEqual(['Alex', 'Alex', 'Jodie', 'Jodie'])
  expect(model.tasks().every(({ status }) => status === 'done')).toBe(true)
  expect(model.entries.at(-1)?.body).toBe('Gift cards are live.')
  const { log } = crew.session(undefined)
  expect(log.every(isEntry)).toBe(true)
  expect(await verifyChain(log)).toMatchObject({ ok: true })
})

test('the picture at the top of the landing page finds every task it has a place for', () => {
  const titles = new Set([...jobOf().works.values()].map(({ title }) => title))
  expect([...PLACES.keys()].filter((title) => !titles.has(title))).toEqual([])
})
