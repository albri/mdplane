import { zCreateWorkspaceResponse } from '@mdplane/contract'
import { runInDurableObject } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'

export const ORIGIN = 'https://mdplane.test'

let address = 0
let caller = 0

const pathOf = (url: string) => url.slice(ORIGIN.length)

// Each request comes from an address of its own unless it names one, so the per-address limit
// only counts in the tests about it.
export function call(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (!headers.has('CF-Connecting-IP')) {
    caller += 1
    headers.set('CF-Connecting-IP', `198.18.${Math.floor(caller / 250) % 250}.${caller % 250}`)
  }
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, { ...init, headers }))
}

// Runs `work` with some of the Worker's variables changed, and puts them back after.
export async function withVars(
  vars: Record<string, string>,
  work: () => Promise<void>,
): Promise<void> {
  const saved = Object.fromEntries(Object.keys(vars).map((name) => [name, Reflect.get(env, name)]))
  Object.assign(env, vars)
  try {
    await work()
  } finally {
    Object.assign(env, saved)
  }
}

// Each workspace comes from its own address, so the per-address create limit isn't shared.
export async function createWorkspace(name?: string) {
  address += 1
  const response = await call('/workspaces', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'CF-Connecting-IP': `10.0.${Math.floor(address / 250)}.${address % 250}`,
    },
    body: JSON.stringify(name ? { name } : {}),
  })
  if (response.status !== 201) throw new Error(`create returned ${response.status}`)
  const created = zCreateWorkspaceResponse.parse(await response.json())
  return {
    id: created.id,
    read: pathOf(created.links.read),
    append: pathOf(created.links.append),
    write: pathOf(created.links.write),
  }
}

export async function writeFile(link: string, path: string, body: string, etag?: string) {
  return call(`${link}/files/${path}`, {
    method: 'PUT',
    headers: etag ? { 'If-Match': etag } : { 'If-None-Match': '*' },
    body,
  })
}

export async function append(link: string, entry: Record<string, unknown>, key?: string) {
  return call(`${link}/appends`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
    body: JSON.stringify(entry),
  })
}

// Makes everything that has happened in a workspace so many minutes older.
export async function age(id: string, minutes: number): Promise<void> {
  await runInDurableObject(env.WORKSPACES.getByName(id), (_, state) => {
    const { sql } = state.storage
    const earlier = (column: string) =>
      `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}, '-${minutes} minutes')`
    sql.exec(`UPDATE meta SET expires_at = ${earlier('expires_at')}`)
    sql.exec(`UPDATE entries SET at = ${earlier('at')}`)
    sql.exec(`UPDATE leases SET ends = ends - ?`, minutes * 60_000)
  })
}

// Leaves a workspace alone for as long as one lasts, for its alarm to find.
export const expire = (id: string) => age(id, 72 * 60)

// What undoes each migration that changed the schema.
const UNDO: Record<number, string> = {
  16: `DROP INDEX entries_that_end`,
  15: `ALTER TABLE links DROP COLUMN task`,
  14: `DROP INDEX entries_that_mark`,
  13: `DROP INDEX entries_that_tell`,
  12: `DROP INDEX entries_that_add; DROP INDEX entries_that_step; DROP INDEX entries_that_write`,
  11: `DROP INDEX entries_that_turn;
       CREATE INDEX entries_that_close ON entries (ref, seq) WHERE type IN ('response', 'cancel');`,
  10: `ALTER TABLE leases DROP COLUMN ends`,
  9: `DROP INDEX links_by_name; ALTER TABLE links DROP COLUMN name`,
  8: `DROP INDEX entries_that_close; DROP INDEX entries_that_delete`,
  7: `DROP TABLE needs`,
  6: `DROP TABLE steps`,
  5: `DROP TABLE push; DROP TABLE look`,
  2: `DROP TABLE leases`,
  1: `ALTER TABLE meta DROP COLUMN bytes`,
}

// Takes a workspace back to an older version of the schema, as if the deploys since were still to
// come. The next request finds it that way.
export async function rollBack(id: string, version: number): Promise<void> {
  await runInDurableObject(env.WORKSPACES.getByName(id), (instance, { storage: { sql } }) => {
    const { now } = sql.exec<{ now: number }>(`SELECT version AS now FROM schema_version`).one()
    for (let undone = now; undone > version; undone--) sql.exec(UNDO[undone] ?? 'SELECT 1')
    if (version > 0) sql.exec(`UPDATE schema_version SET version = ?`, version)
    else sql.exec(`DROP TABLE schema_version`)
    Reflect.set(instance, 'exists', false)
  })
}

export async function json(response: Response): Promise<unknown> {
  return response.json()
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
