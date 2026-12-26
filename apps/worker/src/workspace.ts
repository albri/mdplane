import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { DurableObject } from 'cloudflare:workers'
import type { output } from 'zod'
import {
  type AppendResult,
  blocksOf,
  chainInput,
  CHANGES_LIMIT,
  changesOf,
  deriveTasks,
  type Entry,
  type EntryContent,
  FILE_VIEW_LIMITS,
  type FileSummary,
  fitting,
  type FileView,
  GENESIS,
  GREETING,
  type Head,
  inOrder,
  isLabelled,
  isTurn,
  isUnfinished,
  type Lease,
  type Link,
  type LiveClose,
  LOG_LIMIT,
  type LogItem,
  type LogPage,
  markBody,
  MORE_BACKLOG,
  markOf,
  needsOf,
  news,
  type Now,
  overlap,
  type Overlap,
  type Problem,
  type PushMessage,
  type PushSubscription,
  type SearchResults,
  type TaskCounts,
  type TaskSource,
  type TaskThread,
  type TaskView,
  type Tier,
  pickTasks,
  questionOf,
  ranOut,
  resultOf,
  SELF,
  stepsOf,
  tallyTasks,
  titleOf,
  type Workspace as WorkspaceView,
  type WriteResult,
  type zAppendRequest,
  zEntryType,
  zTier,
} from '@mdplane/contract'
import { randomString } from './keys.ts'
import { deliver, pushKey } from './push.ts'
import { finder, snippet } from './snippet.ts'

// What the Worker's validation produces, which allows `undefined` where the spec omits a field.
export type AppendInput = output<typeof zAppendRequest>
export type Auth = { tier: Tier; secretHash: string }
export type Failure = Pick<Problem, 'code' | 'status' | 'detail' | 'holder' | 'retryAfterMs'>
// `alone` marks what a link to one task gets, which is written out differently.
export type Result<T> =
  | { ok: true; value: T; created?: boolean; replayed?: boolean; alone?: boolean }
  | { ok: false; problem: Failure }

export type NewLink = {
  id: string
  tier: Tier
  folder: string | null
  name: string | null
  task?: number
  secretHash: string
}
export type LogQuery = {
  path?: string | undefined
  type?: Entry['type'][] | undefined
  except?: string | undefined
  after: number
  limit: number
}
export type FileQuery = { at?: number | undefined; label?: string | undefined }
// `tasks` holds each file's unfinished tasks in order, with only as much of each body as the summary
// shows, and `counts` tallies all of them. Both are empty when the overview is asked for without
// tasks. A link to one task gets that one's `thread` in place of both.
export type Overview = {
  workspace: WorkspaceView
  tasks: Record<string, TaskView[]>
  counts: Record<string, TaskCounts>
  thread?: TaskThread
}

// `polls` is how many long polls may wait at once, and `sockets` how many live connections.
// `pageBytes` is the most entry body text one page of the log carries, and `backlog` the most
// entries a new live connection is sent before it is asked to reconnect for the rest.
export const LIMITS = {
  files: 100,
  entries: LOG_LIMIT,
  links: 50,
  polls: 20,
  sockets: 100,
  subscriptions: 20,
  needs: 20,
  pageBytes: 524_288,
  backlog: 500,
}
const IDEMPOTENCY_MS = 24 * 60 * 60 * 1000
// What an append keeps to answer a retry. A replay reads the entry back from the log, so a saved
// answer holds no second copy of the entry's text and stays small however long it is.
type SavedAnswer = { seq: number } & Omit<AppendResult, 'entry'>
// How long a job has to stay finished before anyone is told. An agent that finishes a task often adds
// the next one.
const SETTLE_MS = 15_000
// How long a push service keeps a message for a browser that is away.
const PUSH_TTL_SECONDS = 24 * 60 * 60
const isSelf = (name: string) => name.toLowerCase() === SELF
const ALL = zTier.options

const NOT_FOUND: Failure = { code: 'not_found', status: 404 }
const fail = <T>(status: number, code: Failure['code'], detail?: string): Result<T> => ({
  ok: false,
  problem: detail ? { status, code, detail } : { status, code },
})
const ok = <T>(value: T, extra: { created?: boolean; alone?: boolean } = {}): Result<T> => ({
  ok: true,
  value,
  ...extra,
})

const ENTRY = `seq, at, path, type, author, ref, body, version, content_hash AS contentHash, prev, hash`
// More of a task's body than the overview's one-line summary of it needs.
const SUMMARY_CHARS = 240
// How many of the newest entries a page shows before it has read the log, and the most of all kinds it
// is sent for that.
const RECENT = 200
const MOST_NOW = 5000
// How much of a search result's text its snippet is cut from. A match further into a long body
// gets a snippet of the body's opening.
const SNIPPET_SCAN = 32_768
// A link to one task is an append link, kept under a tier of its own. Code from before there were any
// would take an `a` for a link to everything, should a deploy be taken back. No key it accepts has this
// one, so there it's a link that doesn't work.
const TASK_TIER = 't'
const LINK = `id, iif(task IS NULL, tier, 'a') AS tier, folder, name, task, created_at AS createdAt`
// SQLite uses the index of these only for a query that names them all in the same words.
const TURNS = `'claim', 'stuck', 'answer', 'response', 'cancel', 'lapse'`
const CLOSES = `'response', 'cancel'`
// Narrows a query to the tasks a range is among, by the column that has them.
const isAmong = (task: 'seq' | 'ref', { among }: Range) =>
  among ? `AND ${task} IN (SELECT value FROM json_each(?))` : ''
// The entries that can say more than the list of tasks does, for the index of those. `unsaid` picks
// the same ones for the landing page.
const TELLING = `type <> 'task' AND (type <> 'claim' OR body IS NOT NULL)`

const SCHEMA = `
  CREATE TABLE meta (id TEXT NOT NULL, name TEXT, expires_at TEXT);
  CREATE TABLE links (
    id TEXT PRIMARY KEY, tier TEXT NOT NULL, folder TEXT, secret_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL, revoked_at TEXT
  );
  CREATE TABLE entries (
    seq INTEGER PRIMARY KEY, at TEXT NOT NULL, path TEXT NOT NULL, type TEXT NOT NULL,
    author TEXT NOT NULL, ref INTEGER, body TEXT, version INTEGER, content_hash TEXT,
    prev TEXT NOT NULL, hash TEXT NOT NULL
  );
  CREATE INDEX entries_by_path ON entries (path, seq);
  CREATE TABLE bodies (content_hash TEXT PRIMARY KEY, body TEXT NOT NULL);
  CREATE TABLE idempotency (
    key TEXT PRIMARY KEY, request_hash TEXT NOT NULL, response TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX idempotency_by_age ON idempotency (created_at);
  CREATE VIRTUAL TABLE search USING fts5 (text, path UNINDEXED, seq UNINDEXED);
`

// Each one takes the schema a version further. A new workspace runs them all after SCHEMA; one
// made before a deploy runs the ones it hasn't had the first time it's used after it. Durable
// Objects refuse PRAGMA user_version, so the version is kept in a table.
const MIGRATIONS = [
  // 1: how many bytes of text the workspace holds, for its budget.
  `ALTER TABLE meta ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;
   UPDATE meta SET bytes =
     (SELECT COALESCE(SUM(length(CAST(body AS BLOB))), 0) FROM entries) +
     (SELECT COALESCE(SUM(length(CAST(body AS BLOB))), 0) FROM bodies);`,
  // 2: the token of the newest claim on each task. A token isn't a credential, since an append
  // link can cancel any task anyway; it stops two agents from both holding one task, so it is
  // kept as it is.
  `CREATE TABLE leases (task INTEGER PRIMARY KEY, token TEXT NOT NULL);`,
  // 3: revoking a link now deletes it, so only live links count toward the limit and making and
  // revoking links can't grow the table.
  `DELETE FROM links WHERE revoked_at IS NOT NULL;`,
  // 4: a saved answer to a retried append keeps the entry's seq and the lease, not the response.
  `UPDATE idempotency SET response = json_object(
     'seq', json_extract(response, '$.entry.seq'), 'lease', json_extract(response, '$.lease'));`,
  // 5: the browsers that asked for push notifications, each through the link it asked with. While
  // there are any, `look` has one row: when the tasks were last looked at for news, where the log
  // ended then, and when to look next.
  `CREATE TABLE push (
     endpoint TEXT PRIMARY KEY, link TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL
   );
   CREATE TABLE look (at INTEGER NOT NULL, seen INTEGER NOT NULL, next INTEGER);`,
  // 6: how many steps each task has, if any, so that counting them reads no bodies.
  `CREATE TABLE steps (task INTEGER PRIMARY KEY, total INTEGER NOT NULL);`,
  // 7: the tasks each task needs, if any, as a JSON array. A later task that blocks it is added.
  `CREATE TABLE needs (task INTEGER PRIMARY KEY, tasks TEXT NOT NULL);`,
  // 8: whether a task in another file is finished, without reading that file's log. Each task is
  // closed by one entry at most, and few files are ever deleted.
  `CREATE INDEX entries_that_close ON entries (ref, seq) WHERE type IN ('response', 'cancel');
   CREATE INDEX entries_that_delete ON entries (path, seq) WHERE type = 'delete';`,
  // 9: who a link is for, if anyone. No two links share a name, in any case.
  `ALTER TABLE links ADD COLUMN name TEXT COLLATE NOCASE;
   CREATE UNIQUE INDEX links_by_name ON links (name);`,
  // 10: when each claim runs out. From here on a claim that's over has no row. One that was running
  // before this has no end, so nothing says when it runs out.
  `ALTER TABLE leases ADD COLUMN ends INTEGER;`,
  // 11: the entries that say where a task stands, so that finding its newest one reads no others.
  // That one also says whether the task is finished, which had an index of its own.
  `CREATE INDEX entries_that_turn ON entries (ref, seq) WHERE type IN (${TURNS});
   DROP INDEX entries_that_close;`,
  // 12: indexes that lead to a file's tasks, their finished steps and its versions, so that no view
  // or append reads the history around them. From here on the log alone says who holds a task, so any
  // claim it doesn't know the end of gets one, 10 minutes after it was made. If that has passed, the
  // log says next that it ran out. An empty token is nobody's.
  `CREATE INDEX entries_that_add ON entries (path, seq) WHERE type = 'task';
   CREATE INDEX entries_that_step ON entries (ref, seq) WHERE type = 'step';
   CREATE INDEX entries_that_write ON entries (path, seq) WHERE type IN ('write', 'delete');
   INSERT INTO leases (task, token, ends)
     SELECT ref, '', CAST(strftime('%s', at) AS INTEGER) * 1000 + 600000 FROM entries AS claim
     WHERE type = 'claim' AND seq = (
       SELECT MAX(seq) FROM entries WHERE ref = claim.ref AND type IN (${TURNS}))
     ON CONFLICT (task) DO UPDATE SET ends = COALESCE(ends, excluded.ends);`,
  // 13: an index that leads to what was said about a file or about one of its tasks, so that a view
  // reads no more than it shows, however much there is.
  `CREATE INDEX entries_that_tell ON entries (path, ref, seq) WHERE ${TELLING};`,
  // 14: an index that leads to the newest mark on a task, which says its level and labels.
  `CREATE INDEX entries_that_mark ON entries (ref, seq) WHERE type = 'mark';`,
  // 15: the one task a link is limited to, if any.
  `ALTER TABLE links ADD COLUMN task INTEGER;`,
  // 16: an index of the entries that finish a task, with all that a count of them or a search for the
  // ones left needs, so that a view reads no more of a finished task than that it is.
  `CREATE INDEX entries_that_end ON entries (path, seq, ref, type) WHERE type IN (${CLOSES});`,
]

// How long a workspace lasts after the last entry someone writes, or null if it's kept.
export function lifetimeMs(env: Env): number | null {
  const hours = Number(env.WORKSPACE_TTL_HOURS)
  return hours > 0 ? hours * 3_600_000 : null
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
const EMPTY = sha256('')
const newClaimToken = () => randomString(20)
const utf8Bytes = (text: string) => Buffer.byteLength(text, 'utf8')

// A folder-limited link sees paths under its folder; a link without one sees everything.
const inScope = (folder: string | null, path: string) =>
  folder === null || path.startsWith(`${folder}/`)
const within = (outer: string | null, inner: string | null) =>
  outer === null || (inner !== null && (inner === outer || inner.startsWith(`${outer}/`)))

// How far a link reaches: a folder or everything, and one task or all of them.
type Scope = Pick<Link, 'folder' | 'task'>

// All that a link to one task may post.
const TASK_LINK_TYPES: readonly Entry['type'][] = ['claim', 'comment', 'step', 'stuck', 'response']
// The entries that can end a task, or take it away with its file.
const ENDS: readonly Entry['type'][] = ['response', 'cancel', 'delete']

const visible = (entry: Entry, { folder }: Scope): LogItem =>
  inScope(folder, entry.path)
    ? entry
    : { seq: entry.seq, prev: entry.prev, hash: entry.hash, redacted: true }

function etagMatches(header: string, hash: string): boolean {
  return header
    .split(',')
    .map((tag) => tag.trim().replace(/^W\//, '').replaceAll('"', ''))
    .some((tag) => tag === '*' || tag === hash)
}

// A socket either follows the log for a reader or holds one long poll for the Worker. A poll's
// socket keeps what the poll asked for, because hibernation drops everything held in memory.
// `until` is when the Worker will have closed it.
type Poll = Omit<LogQuery, 'limit'> & { until: number }
// `upto` is the last entry to take into account, and `leases` when each running claim ends.
type TaskQuery = {
  since: number
  upto: number
  bodyChars: number
  leases?: Map<number, number> | undefined
  // Leaves out every other task.
  only?: number[] | undefined
}

// The entries to look at, and a JSON list of the only tasks that count, or null when all do.
type Range = { since: number; upto: number; among?: string | null }

// A task, or null for the file itself, the entry after which to look for what was said about it, and
// whether the newest of that has a place before anything else.
type About = [ref: number | null, after: number, first: boolean]

// A file's newest write, and the entry its current life began after.
type FileState = { write: Entry; since: number }

type SocketState = Scope & { linkId: string; poll?: Poll }
type SocketKind = 'live' | 'poll'
type Waiting = { socket: WebSocket; scope: Scope; poll: Poll }

// Time for the Worker to close a poll's socket after its wait is up.
const POLL_GRACE_MS = 2000

// One workspace. Every method that changes state runs synchronously from authorisation to the
// sealed entry, so requests never interleave and the log needs no locks.
export class Workspace extends DurableObject<Env> {
  private readonly sql = this.ctx.storage.sql
  private exists = false

  private get leaseMs(): number {
    return Number(this.env.LEASE_SECONDS) * 1000
  }

  // Reading sqlite_master doesn't write, so a request for a workspace that was never created
  // leaves nothing behind.
  private created(): boolean {
    if (
      !this.exists &&
      this.sql.exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'`).toArray()
        .length > 0
    ) {
      this.migrate()
      this.exists = true
    }
    return this.exists
  }

  private migrate(): void {
    const versioned =
      this.sql
        .exec(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_version'`)
        .toArray().length > 0
    const version = versioned
      ? this.sql.exec<{ version: number }>(`SELECT version FROM schema_version`).one().version
      : 0
    if (version >= MIGRATIONS.length) return
    this.ctx.storage.transactionSync(() => {
      for (const step of MIGRATIONS.slice(version)) this.sql.exec(step)
      if (!versioned) this.sql.exec(`CREATE TABLE schema_version (version INTEGER NOT NULL)`)
      this.sql.exec(`DELETE FROM schema_version`)
      this.sql.exec(`INSERT INTO schema_version VALUES (?)`, MIGRATIONS.length)
    })
  }

  async create(input: {
    id: string
    name: string | null
    expiresAt: string | null
    links: NewLink[]
  }): Promise<void> {
    if (this.created()) throw new Error('Workspace ID collision')
    const now = new Date().toISOString()
    this.ctx.storage.transactionSync(() => {
      this.sql.exec(SCHEMA)
      this.sql.exec(`INSERT INTO meta VALUES (?, ?, ?)`, input.id, input.name, input.expiresAt)
      this.migrate()
      for (const link of input.links) this.insertLink(link, now)
    })
    this.exists = true
    if (input.expiresAt) await this.ctx.storage.setAlarm(Date.parse(input.expiresAt))
  }

  // An object has one alarm, so it is set for whichever comes first: a claim running out, the next
  // look for news or the end of the workspace.
  private setAlarm(): void {
    const { next } = this.sql
      .exec<{ next: number | null }>(
        `SELECT MIN(next) AS next
         FROM (SELECT ends AS next FROM leases UNION ALL SELECT next FROM look)`,
      )
      .one()
    const { expiresAt } = this.meta()
    const time = Math.min(next ?? Infinity, expiresAt ? Date.parse(expiresAt) : Infinity)
    if (time < Infinity) void this.ctx.storage.setAlarm(time)
  }

  // An entry moves the workspace's end but not its alarm, so an alarm set for an end that has moved
  // finds time left, and is set again for the new one.
  override async alarm(): Promise<void> {
    if (!this.created()) return
    const { expiresAt } = this.meta()
    if (!expiresAt || Date.now() < Date.parse(expiresAt)) {
      this.lapse(Date.now())
      return this.tell()
    }
    for (const socket of this.ctx.getWebSockets()) this.end(socket, 1008, 'Workspace expired')
    await this.ctx.storage.deleteAll()
    this.exists = false
  }

  private meta(): { id: string; name: string | null; expiresAt: string | null } {
    const { first, ...meta } = this.sql
      .exec<{ id: string; name: string | null; first: string | null }>(
        `SELECT id, name, expires_at AS first FROM meta`,
      )
      .one()
    return { ...meta, expiresAt: first === null ? null : this.endsAt(first) }
  }

  // A workspace lasts for its lifetime after the last thing someone wrote in it, and at least until
  // `first`, the end it was made with. The log says when that was, so an entry costs no other write.
  private endsAt(first: string): string | null {
    const lifetime = lifetimeMs(this.env)
    if (lifetime === null) return null
    const wrote = this.lastWritten()
    const end = wrote === null ? first : new Date(Date.parse(wrote) + lifetime).toISOString()
    return end > first ? end : first
  }

  // When someone last wrote something. The workspace's own entries don't count, and neither does a
  // renewed claim, or a script that someone forgot could keep a workspace for good.
  private lastWritten(): string | null {
    const [last] = this.sql
      .exec<{ at: string }>(
        `SELECT at FROM entries AS entry
         WHERE NOT (type = 'lapse' AND author = '${SELF}') AND NOT (type = 'claim' AND EXISTS (
           SELECT 1 FROM entries AS before
           WHERE type = 'claim' AND author = entry.author AND seq = (
             SELECT MAX(seq) FROM entries
             WHERE ref = entry.ref AND seq < entry.seq AND type IN (${TURNS}))))
         ORDER BY seq DESC LIMIT 1`,
      )
      .toArray()
    return last?.at ?? null
  }

  private alive(): boolean {
    if (!this.created()) return false
    const { expiresAt } = this.meta()
    return !expiresAt || Date.now() < Date.parse(expiresAt)
  }

  // Every way a link can fail to authorise ends in the same NOT_FOUND. A link to one task fails
  // unless the method says that it serves those, and once the log says that its task is over. A
  // request that comes before the alarm of a claim that has run out finds the log saying so all the
  // same.
  private authorize(
    auth: Auth,
    tiers: readonly Tier[] = ALL,
    servesTaskLinks = false,
  ): Link | null {
    if (!this.alive()) return null
    const [link] = this.sql
      .exec<Link>(`SELECT ${LINK} FROM links WHERE secret_hash = ?`, auth.secretHash)
      .toArray()
    if (!link || link.tier !== auth.tier || !tiers.includes(link.tier)) return null
    if ((link.task !== null && !servesTaskLinks) || !this.works(link)) return null
    this.lapse(Date.now())
    return link
  }

  // Whether a file is in a link's scope. A link to one task has only the file it's in.
  private reaches({ folder, task }: Scope, path: string): boolean {
    return inScope(folder, path) && (task === null || path === this.taskPath(task))
  }

  private head(): Head {
    const [row] = this.sql
      .exec<Head>(`SELECT seq, hash FROM entries ORDER BY seq DESC LIMIT 1`)
      .toArray()
    return row ?? { seq: 0, hash: GENESIS }
  }

  // The newest entry a link can see. For a link to one task that's not the newest there is, which
  // would say how much goes on elsewhere.
  private headFor(scope: Scope): Head {
    if (!scope.task) return this.head()
    const { sql, args } = this.about(scope.task, scope)
    return this.sql
      .exec<Head>(`SELECT seq, hash FROM entries WHERE ${sql} ORDER BY seq DESC LIMIT 1`, ...args)
      .one()
  }

  // `text` is the body of the file that a write makes, and `replaced` the file as it was before a write
  // or a delete, if there was one.
  private seal(
    content: Omit<EntryContent, 'seq' | 'at'>,
    text: string | null,
    replaced: FileState | null = null,
  ): Entry {
    const head = this.head()
    const entry: EntryContent = { seq: head.seq + 1, at: new Date().toISOString(), ...content }
    const sealed: Entry = {
      ...entry,
      prev: head.hash,
      hash: sha256(chainInput(head.hash, entry)),
    }
    this.sql.exec(
      `INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      sealed.seq,
      sealed.at,
      sealed.path,
      sealed.type,
      sealed.author,
      sealed.ref,
      sealed.body,
      sealed.version,
      sealed.contentHash,
      sealed.prev,
      sealed.hash,
    )
    this.index(sealed, text, replaced)
    this.broadcast(sealed)
    return sealed
  }

  // Search covers each file's current body and the log of files that still exist. A mark says nothing
  // in anyone's words, and an old one would find a task by a label it no longer has. A row's ID is its
  // entry's `seq`, since FTS5 finds a row by its ID or its words and reads every row for anything else.
  private index(entry: Entry, text: string | null, replaced: FileState | null): void {
    const { seq, path, type, body } = entry
    const insert = `INSERT INTO search (rowid, text, path, seq) VALUES (?, ?, ?, ?)`
    if (type === 'write' || type === 'delete') {
      if (replaced) this.unindex(path, replaced, type === 'delete')
      if (text) this.sql.exec(insert, seq, text, path, null)
    } else if (body && type !== 'mark') {
      this.sql.exec(insert, seq, body, path, seq)
    }
  }

  // Takes a file's body out of search, and its log too when `all` of it goes. Rows from before their IDs
  // were chosen have lower ones, never a `seq` still to come. When some aren't where they should be, one
  // read of the whole table finds them, and the body that replaces them has the right ID.
  private unindex(path: string, { write, since }: FileState, all: boolean): void {
    const seqs = write.contentHash === EMPTY ? [] : [write.seq]
    if (all) {
      const said = this.sql.exec<{ seq: number }>(
        `SELECT seq FROM entries WHERE path = ? AND seq > ? AND body <> '' AND type <> 'mark'`,
        path,
        since,
      )
      for (const { seq } of said) seqs.push(seq)
    }
    const which = `path = ? ${all ? '' : 'AND seq IS NULL'}`
    this.sql.exec(
      `DELETE FROM search WHERE rowid IN (SELECT value FROM json_each(?)) AND ${which}`,
      JSON.stringify(seqs),
      path,
    )
    const { gone } = this.sql.exec<{ gone: number }>(`SELECT changes() AS gone`).one()
    if (gone < seqs.length) this.sql.exec(`DELETE FROM search WHERE ${which}`, path)
  }

  // Live sockets with the same folder get the same message, so each folder's is serialised once. A
  // link to one task has none.
  private broadcast(entry: Entry): void {
    const messages = new Map<string | null, string>()
    for (const socket of this.open('live')) {
      const scope: SocketState = socket.deserializeAttachment()
      const message = messages.get(scope.folder) ?? JSON.stringify(visible(entry, scope))
      messages.set(scope.folder, message)
      socket.send(message)
    }
    for (const waiting of this.waiting()) this.answer(waiting, entry)
  }

  // Each poll gets the page it would read now: the entry if it is one the poll waits for, or else
  // no entries and the new head. The Worker answers with the first page that has an entry, or
  // the last one when the wait is up. A link to one task isn't told of the entries it can't see. If
  // its task is over and the poll has no answer, the Worker finds that the link has gone too.
  private answer({ socket, scope, poll }: Waiting, entry: Entry): void {
    const seen =
      !scope.task ||
      entry.ref === scope.task ||
      (ENDS.includes(entry.type) && this.endings(scope).some(({ seq }) => seq === entry.seq))
    const wanted = seen && this.wants(scope, poll, entry)
    if (seen) {
      const page: LogPage = {
        entries: wanted ? [visible(entry, scope)] : [],
        cursor: Math.max(poll.after, entry.seq),
        head: { seq: entry.seq, hash: entry.hash },
      }
      socket.send(JSON.stringify(page))
    }
    if (wanted) socket.close(1000, 'Answered')
    else if (scope.task && ENDS.includes(entry.type) && !this.unfinished(scope.task)) {
      this.end(socket, 1008, 'Task is over')
    }
  }

  // Whether `page` would have a new entry for this poll.
  private wants(scope: Scope, poll: Poll, entry: Entry): boolean {
    const { after, path, type, except } = poll
    if (entry.seq <= after || (path && entry.path !== path)) return false
    if (!('redacted' in visible(entry, scope))) {
      return entry.author !== except && (!type || type.includes(entry.type))
    }
    if (!type) return true
    // Nothing else ends a task, so most entries don't have to be looked up.
    return ENDS.includes(entry.type) && this.endsOutside(scope).includes(entry.seq)
  }

  // A socket closed here, after its backlog, a revoke or an answer, stays listed until the other
  // end answers, and sending to it would throw after the entry is sealed.
  private open(kind: SocketKind): WebSocket[] {
    return this.ctx.getWebSockets(kind).filter((socket) => socket.readyState === WebSocket.OPEN)
  }

  // A poll's socket still open after its wait belongs to a request the Worker lost, say to a
  // client that went away. Closing it here stops it holding a place for good.
  private waiting(): Waiting[] {
    const now = Date.now()
    const polls: Waiting[] = []
    for (const socket of this.open('poll')) {
      const { poll, ...scope }: SocketState = socket.deserializeAttachment()
      if (poll && now < poll.until) polls.push({ socket, scope, poll })
      else socket.close(1000, 'Wait is up')
    }
    return polls
  }

  private logFull(): boolean {
    return this.head().seq >= LIMITS.entries
  }

  // Refuses text that would take the workspace over its budget. The budget counts each entry's
  // body and each distinct version of a file body, which is what its storage grows with.
  private overBudget<T>(bytes: number): Result<T> | null {
    const max = Number(this.env.WORKSPACE_MAX_BYTES)
    if (!(max > 0) || bytes === 0) return null
    const used = this.sql.exec<{ bytes: number }>(`SELECT bytes FROM meta`).one().bytes
    if (used + bytes <= max) return null
    return fail(
      409,
      'workspace_full',
      `A workspace holds at most ${max} bytes of text. It holds ${used}, and this needs ${bytes} more.`,
    )
  }

  private spend(bytes: number): void {
    if (bytes > 0) this.sql.exec(`UPDATE meta SET bytes = bytes + ?`, bytes)
  }

  // The file's newest write, unless it has been deleted since, and where its current life began.
  private fileState(path: string, upto: number): FileState | null {
    const [last] = this.sql
      .exec<Entry>(
        `SELECT ${ENTRY} FROM entries WHERE path = ? AND type IN ('write', 'delete') AND seq <= ?
         ORDER BY seq DESC LIMIT 1`,
        path,
        upto,
      )
      .toArray()
    if (!last || last.type === 'delete') return null
    const { since } = this.sql
      .exec<{ since: number }>(
        `SELECT COALESCE(MAX(seq), 0) AS since FROM entries WHERE path = ? AND type = 'delete' AND seq < ?`,
        path,
        last.seq,
      )
      .one()
    return { write: last, since }
  }

  // Each path's newest write or delete is found in one grouped pass over an index of only those, so
  // listing stays fast for a file with a long history.
  private liveFiles(): FileSummary[] {
    return this.sql
      .exec<FileSummary>(
        `WITH newest AS (
           SELECT MAX(seq) AS seq FROM entries WHERE type IN ('write', 'delete') GROUP BY path
         )
         SELECT e.path, e.version, e.content_hash AS contentHash, e.at AS updatedAt,
                (SELECT MAX(seq) FROM entries x WHERE x.path = e.path) AS lastSeq
         FROM newest JOIN entries e ON e.seq = newest.seq
         WHERE e.type = 'write'
         ORDER BY e.path`,
      )
      .toArray()
  }

  // A file's unfinished tasks, and how many ended each way. Two indexes alone say so, which is much less
  // to read than what the status of every finished task would take.
  private tally(path: string, range: Range) {
    const { since, upto, among } = range
    const only = among ? [among] : []
    const left = this.sql
      .exec<{ seq: number }>(
        `SELECT seq FROM entries
         WHERE path = ? AND seq > ? AND seq <= ? AND type = 'task' AND seq NOT IN (
           SELECT ref FROM entries WHERE path = ? AND seq > ? AND seq <= ? AND type IN (${CLOSES}))
         ${isAmong('seq', range)} ORDER BY seq`,
        path,
        since,
        upto,
        path,
        since,
        upto,
        ...only,
      )
      .toArray()
      .map(({ seq }) => seq)
    const { done, cancelled } = this.sql
      .exec<{ done: number; cancelled: number }>(
        `SELECT COUNT(*) FILTER (WHERE type = 'response') AS done,
                COUNT(*) FILTER (WHERE type = 'cancel') AS cancelled
         FROM entries
         WHERE path = ? AND seq > ? AND seq <= ? AND type IN (${CLOSES}) ${isAmong('ref', range)}`,
        path,
        since,
        upto,
        ...only,
      )
      .one()
    return { left, done, cancelled }
  }

  // The tasks with a label, as a range takes them. An index leads to the newest mark on each task.
  private labelled(label: string | undefined, upto: number): string | null {
    if (label === undefined) return null
    const marks = this.sql
      .exec<{ ref: number; body: string }>(
        `SELECT ref, body, MAX(seq) FROM entries WHERE type = 'mark' AND seq <= ? GROUP BY ref`,
        upto,
      )
      .toArray()
    return JSON.stringify(
      marks.filter(({ body }) => isLabelled(markOf(body), label)).map(({ ref }) => ref),
    )
  }

  // A file's tasks that ended, the last to end first.
  private ended(path: string, range: Range, limit = -1): number[] {
    return this.sql
      .exec<{ ref: number }>(
        `SELECT ref FROM entries
         WHERE path = ? AND seq > ? AND seq <= ? AND type IN (${CLOSES}) ${isAmong('ref', range)}
         ORDER BY seq DESC LIMIT ?`,
        path,
        range.since,
        range.upto,
        ...(range.among ? [range.among] : []),
        limit,
      )
      .toArray()
      .map(({ ref }) => ref)
  }

  // The status of a file's tasks, or of `only` some, with at most `bodyChars` of each body, so a file
  // with thousands of long tasks can't fill the object's memory or a response.
  private tasks(path: string, query: TaskQuery): TaskView[] {
    return this.derive(this.taskRows(path, query), query)
  }

  // The same tasks, each with the entry that put it where it is.
  private turned(path: string, query: TaskQuery): (TaskView & { turn: TaskSource })[] {
    const rows = this.taskRows(path, query)
    const turns = new Map(rows.filter(isTurn).map((row) => [row.ref ?? row.seq, row]))
    return this.derive(rows, query).flatMap((task) => {
      const turn = turns.get(task.seq)
      return turn ? [{ ...task, turn }] : []
    })
  }

  private derive(rows: TaskSource[], { upto, leases }: TaskQuery): TaskView[] {
    return deriveTasks(rows, (seq) => this.unfinished(seq, upto), leases)
  }

  // When each running claim ends.
  private leases(): Map<number, number> {
    const rows = this.sql.exec<{ task: number; ends: number }>(`SELECT task, ends FROM leases`)
    return new Map(rows.toArray().map(({ task, ends }) => [task, ends]))
  }

  // The path of a task that was there at `upto`, unless its file has been deleted since.
  private taskPath(seq: number, upto = Number.MAX_SAFE_INTEGER): string | null {
    const [task] = this.sql
      .exec<{ path: string }>(
        `SELECT path FROM entries AS task WHERE seq = ? AND seq <= ? AND type = 'task'
         AND NOT EXISTS (SELECT 1 FROM entries
           WHERE path = task.path AND type = 'delete' AND seq > task.seq AND seq <= ?)`,
        seq,
        upto,
        upto,
      )
      .toArray()
    return task?.path ?? null
  }

  // Whether a task takes an answer: it's stuck, or it's an open question that has had none. All of its
  // log counts, so one that was answered, claimed and lapsed isn't asking again.
  private awaitsAnswer({ seq, status, body }: TaskView): boolean {
    if (status !== 'open' || questionOf(body) === null) return status === 'stuck'
    return (
      this.sql
        .exec(
          `SELECT 1 FROM entries WHERE ref = ? AND type IN (${TURNS}) AND type = 'answer' LIMIT 1`,
          seq,
        )
        .toArray().length === 0
    )
  }

  private unfinished(seq: number, upto = Number.MAX_SAFE_INTEGER): boolean {
    if (this.taskPath(seq, upto) === null) return false
    // Nothing but a comment can follow the entry that finishes a task.
    const [last] = this.sql
      .exec<{ type: string }>(
        `SELECT type FROM entries WHERE ref = ? AND seq <= ? AND type IN (${TURNS})
         ORDER BY seq DESC LIMIT 1`,
        seq,
        upto,
      )
      .toArray()
    return last?.type !== 'response' && last?.type !== 'cancel'
  }

  // The entries that say where tasks stand: each one's own, its finished steps, its newest turn and
  // its newest mark, which has to be whole. Indexes lead to them, so this takes as long as there are
  // tasks, however much was said about them.
  private taskRows(path: string, { since, upto, bodyChars, only }: TaskQuery): TaskSource[] {
    // Only what statuses need. The columns after the body would make SQLite step through every
    // long body to reach them.
    return this.sql
      .exec<Omit<TaskSource, 'needs'> & { needs: string | null }>(
        `WITH task AS (
           SELECT seq FROM entries
           WHERE path = ? AND seq > ? AND seq <= ? AND type = 'task'
           ${only ? 'AND seq IN (SELECT value FROM json_each(?))' : ''}
         )
         SELECT seq, at, type, author, ref,
                COALESCE((SELECT total FROM steps WHERE task = seq), 0) AS steps,
                (SELECT tasks FROM needs WHERE task = seq) AS needs,
                CASE type WHEN 'mark' THEN body ELSE ${bodyChars > 0 ? 'substr(body, 1, ?)' : "''"} END AS body
         FROM entries
         WHERE seq IN (
           SELECT seq FROM task
           UNION ALL
           SELECT (SELECT MAX(seq) FROM entries
                   WHERE ref = task.seq AND seq <= ? AND type IN (${TURNS})) FROM task
           UNION ALL
           SELECT (SELECT MAX(seq) FROM entries
                   WHERE ref = task.seq AND seq <= ? AND type = 'mark') FROM task
           UNION ALL
           SELECT step.seq FROM task JOIN entries AS step ON step.ref = task.seq
           WHERE step.type = 'step' AND step.seq <= ?
         )
         ORDER BY seq`,
        path,
        since,
        upto,
        ...(only ? [JSON.stringify(only)] : []),
        ...(bodyChars > 0 ? [bodyChars] : []),
        upto,
        upto,
        upto,
      )
      .toArray()
      .map((row) => ({ ...row, needs: row.needs === null ? [] : JSON.parse(row.needs) }))
  }

  // A format that shows no tasks asks for none.
  overview(
    auth: Auth,
    options: { tasks: boolean; label?: string | undefined } = { tasks: true },
  ): Result<Overview> {
    const link = this.authorize(auth, ALL, true)
    if (!link) return { ok: false, problem: NOT_FOUND }
    const meta = this.meta()
    if (link.task !== null) {
      const thread = this.thread(link, link.task)
      if (!thread) return { ok: false, problem: NOT_FOUND }
      const workspace = { ...meta, link, head: thread.head, files: [], pushKey: null }
      return ok({ workspace, tasks: {}, counts: {}, thread })
    }
    const head = this.head()
    const files = this.liveFiles().filter((file) => inScope(link.folder, file.path))
    const workspace = { ...meta, link, head, files, pushKey: pushKey(this.env) }
    if (!options.tasks) return ok({ workspace, tasks: {}, counts: {} })
    const tasks: Record<string, TaskView[]> = {}
    const counts: Record<string, TaskCounts> = {}
    const leases = this.leases()
    const among = this.labelled(options.label, head.seq)
    for (const file of files) {
      const state = this.fileState(file.path, head.seq)
      if (!state) continue
      const { left, done, cancelled } = this.tally(file.path, {
        since: state.since,
        upto: head.seq,
        among,
      })
      const unfinished = this.tasks(file.path, {
        since: state.since,
        upto: head.seq,
        bodyChars: SUMMARY_CHARS,
        leases,
        only: left,
      })
      counts[file.path] = { ...tallyTasks(unfinished), done, cancelled }
      tasks[file.path] = unfinished.toSorted(inOrder)
    }
    return ok({ workspace, tasks, counts })
  }

  private bodyOf(contentHash: string): string {
    return this.sql
      .exec<{ body: string }>(`SELECT body FROM bodies WHERE content_hash = ?`, contentHash)
      .one().body
  }

  // The file of a link's one task, without what it says about others.
  private readBrief(link: Link, task: number, path: string): Result<FileView> {
    const thread = this.thread(link, task)
    const state = this.fileState(path, this.head().seq)
    if (!thread || !state) return { ok: false, problem: NOT_FOUND }
    const contentHash = state.write.contentHash ?? ''
    return ok(
      {
        path,
        at: thread.head.seq,
        head: thread.head,
        version: state.write.version ?? 1,
        contentHash,
        body: this.bodyOf(contentHash),
        since: state.since,
        tasks: [thread.task],
        entries: thread.entries,
        omitted: { tasks: 0, entries: thread.omitted.entries },
      },
      { alone: true },
    )
  }

  // The entries that say where the work stands, for a page to show before it has read the whole log. A
  // task that's finished is cut to what shows that. Null means that it's too much for one reply.
  now(auth: Auth): Result<Now | null> {
    const link = this.authorize(auth)
    if (!link) return { ok: false, problem: NOT_FOUND }
    const head = this.head()
    const from = Math.max(0, head.seq - RECENT)
    const scope = link.folder === null ? '' : `${link.folder}/`
    // In the order they first posted. Grouping them in SQL would read each row twice.
    const authors = new Map<string, Now['authors'][number]>()
    for (const [author, at, ref] of this.sql
      .exec(
        `SELECT author, at, ref FROM entries
         WHERE type NOT IN ('write', 'delete') AND author <> '${SELF}' AND substr(path, 1, ?) = ?
         ORDER BY seq`,
        scope.length,
        scope,
      )
      .raw<[string, string, number | null]>()) {
      authors.set(author, { author, at, ref })
    }
    // What someone has just said is no use without the thread it's in.
    const whole = new Set(
      this.sql
        .exec<{ ref: number }>(`SELECT ref FROM entries WHERE seq > ? AND ref IS NOT NULL`, from)
        .toArray()
        .map(({ ref }) => ref),
    )
    const wanted: number[] = []
    const finished: Now['finished'] = []
    for (const { path } of this.liveFiles().filter((file) => inScope(link.folder, file.path))) {
      const state = this.fileState(path, head.seq)
      if (!state) continue
      const versions = this.sql.exec<{ seq: number }>(
        `SELECT seq FROM entries
         WHERE path = ? AND type IN ('write', 'delete') AND seq > ? ORDER BY seq`,
        path,
        state.since,
      )
      wanted.push(...versions.toArray().map(({ seq }) => seq))
      const ended = this.finished(path, state.since)
      const over = new Set(ended.flatMap(([{ seq }]) => (whole.has(seq) ? [] : [seq])))
      for (const pair of ended) if (over.has(pair[0].seq)) finished.push(...pair)
      wanted.push(...this.threads(path, state.since, over))
    }
    const entries: Entry[] = []
    let bytes = 0
    for (const entry of this.sql.exec<Entry>(
      `SELECT ${ENTRY} FROM entries
       WHERE seq IN (
         SELECT value FROM json_each(?)
         UNION ALL
         SELECT seq FROM entries WHERE seq > ? AND substr(path, 1, ?) = ?)
       ORDER BY seq`,
      JSON.stringify(wanted),
      from,
      scope.length,
      scope,
    )) {
      bytes += utf8Bytes(entry.body ?? '')
      if (bytes > LIMITS.pageBytes || entries.length === MOST_NOW) return ok(null)
      entries.push(entry)
    }
    return ok({
      head,
      from,
      authors: [...authors.values()],
      entries,
      finished: finished.toSorted((a, b) => a.seq - b.seq),
    })
  }

  // Each finished task's own entry and the one that ended it, cut to their first lines.
  private finished(path: string, since: number) {
    type Cut = Now['finished'][number]
    return this.sql
      .exec<{
        seq: number
        at: string
        author: string
        body: string
        steps: number | null
        needs: string | null
        end: number
        endedAt: string
        type: 'response' | 'cancel'
        by: string
        result: string
      }>(
        `SELECT task.seq, task.at, task.author, substr(task.body, 1, ?) AS body,
                (SELECT total FROM steps WHERE task = task.seq) AS steps,
                (SELECT tasks FROM needs WHERE task = task.seq) AS needs,
                ended.seq AS end, ended.at AS endedAt, ended.type, ended.author AS by,
                COALESCE(substr(ended.body, 1, ?), '') AS result
         FROM entries AS task JOIN entries AS ended ON ended.seq = (
           SELECT MAX(seq) FROM entries WHERE ref = task.seq AND type IN (${TURNS}))
         WHERE task.path = ? AND task.seq > ? AND task.type = 'task'
           AND ended.type IN ('response', 'cancel')`,
        SUMMARY_CHARS,
        SUMMARY_CHARS,
        path,
        since,
      )
      .toArray()
      .map((row): [Cut, Cut] => {
        const { seq, at, author, end, endedAt, type, by } = row
        const needs: number[] = row.needs === null ? [] : JSON.parse(row.needs)
        const body = [
          titleOf(row.body),
          ...Array.from({ length: row.steps ?? 0 }, () => '- [ ] …'),
          ...(needs.length > 0 ? [`Needs ${needs.map((need) => `#${need}`).join(', ')}`] : []),
        ].join('\n')
        return [
          { seq, at, path, type: 'task', author, ref: null, body },
          { seq: end, at: endedAt, path, type, author: by, ref: seq, body: resultOf(row.result) },
        ]
      })
  }

  // Every entry about a file's tasks but the ones that are `over`.
  private threads(path: string, since: number, over: Set<number>): number[] {
    const tasks = this.sql
      .exec<{ seq: number }>(
        `SELECT seq FROM entries WHERE path = ? AND seq > ? AND type = 'task'`,
        path,
        since,
      )
      .toArray()
      .flatMap(({ seq }) => (over.has(seq) ? [] : [seq]))
    const said = this.sql
      .exec<{ seq: number }>(
        // CROSS JOIN has SQLite look each task up in the index, and not go through the file's log.
        `WITH task AS (SELECT value AS task FROM json_each(?))
         SELECT seq FROM task CROSS JOIN entries WHERE path = ? AND ref = task AND ${TELLING}
         UNION ALL
         SELECT seq FROM task CROSS JOIN entries WHERE ref = task AND type IN (${TURNS})`,
        JSON.stringify(tasks),
        path,
      )
      .toArray()
    return [...tasks, ...said.map(({ seq }) => seq)]
  }

  readFile(auth: Auth, path: string, { at, label }: FileQuery = {}): Result<FileView> {
    const link = this.authorize(auth, ALL, true)
    if (!link || !this.reaches(link, path)) return { ok: false, problem: NOT_FOUND }
    if (link.task !== null) {
      // An earlier version isn't the brief.
      return at === undefined
        ? this.readBrief(link, link.task, path)
        : { ok: false, problem: NOT_FOUND }
    }
    const head = this.head()
    const upto = Math.min(at ?? head.seq, head.seq)
    const state = this.fileState(path, upto)
    if (!state) return { ok: false, problem: NOT_FOUND }
    const { write, since } = state
    const contentHash = write.contentHash ?? ''
    const body = this.bodyOf(contentHash)
    // Statuses and sizes first, then the bodies of only the tasks and entries the view shows.
    // octet_length() reads a body's size without reading the body. The log doesn't say when a claim
    // was due to end, so only a view of now does.
    const leases = at === undefined ? this.leases() : undefined
    const range = { since, upto, among: this.labelled(label, upto) }
    const { left, done, cancelled } = this.tally(path, range)
    const only = [...left, ...this.ended(path, range, FILE_VIEW_LIMITS.finished)]
    const all = this.turned(path, { since, upto, bodyChars: 0, leases, only })
    const sizes = new Map(
      this.sql
        .exec<{ seq: number; bytes: number }>(
          `SELECT seq, octet_length(body) AS bytes FROM entries
           WHERE seq IN (SELECT value FROM json_each(?))`,
          JSON.stringify(left),
        )
        .toArray()
        .map((row) => [row.seq, row.bytes]),
    )
    const shown = pickTasks(all, (task) => sizes.get(task.seq) ?? 0)
    const bodies = new Map(
      this.sql
        .exec<{ seq: number; body: string | null }>(
          `SELECT seq, body FROM entries WHERE seq IN (SELECT value FROM json_each(?))`,
          JSON.stringify(shown.flatMap(({ seq, turn }) => [seq, turn.seq])),
        )
        .toArray()
        .map((row) => [row.seq, row.body]),
    )
    const tasks = shown.map(({ turn, ...task }) => ({
      ...task,
      body: bodies.get(task.seq) ?? '',
      result: isUnfinished(task) ? null : resultOf(bodies.get(turn.seq) ?? ''),
    }))
    // What led to a result isn't shown, so a finished task has something to add only after its end. A
    // long thread about one task doesn't push out the last word on another that's listed: there are
    // never more tasks in the list than places for entries.
    const listed = new Set(tasks.map(({ seq }) => seq))
    const { entries, cut } = this.said(path, upto, [
      [null, since, false],
      ...left.map((seq): About => [seq, seq, listed.has(seq)]),
      ...this.saidSince(path, range).map(({ ref, seq }): About => [ref, seq, listed.has(ref)]),
    ])
    return ok({
      path,
      at: upto,
      head,
      version: write.version ?? 1,
      contentHash,
      body,
      since,
      tasks,
      entries,
      omitted: { tasks: left.length + done + cancelled - tasks.length, entries: cut },
    })
  }

  // The finished tasks that something was said about after their end, and the entry that ended each.
  // Most have nothing, so finding the others first leaves less to look through for the newest of it.
  private saidSince(path: string, range: Range) {
    return this.sql
      .exec<{ ref: number; seq: number }>(
        `SELECT ref, seq FROM entries AS ended
         WHERE path = ? AND seq > ? AND seq <= ? AND type IN (${CLOSES}) AND EXISTS (
           SELECT 1 FROM entries
           WHERE path = ended.path AND ref = ended.ref AND seq > ended.seq AND seq <= ? AND ${TELLING})
         ${isAmong('ref', range)}`,
        path,
        range.since,
        range.upto,
        range.upto,
        ...(range.among ? [range.among] : []),
      )
      .toArray()
  }

  // The newest entries about any of these that a view has room for, oldest first, and whether there
  // are more. An index leads to them, and for each one it reads at most one more than a view shows:
  // that's enough to know that something is left out, and a count would read the whole log. `also` are
  // entries that have a place before any of those.
  private said(
    path: string,
    upto: number,
    about: About[],
    also: number[] = [],
  ): { entries: Entry[]; cut: boolean } {
    const enough = FILE_VIEW_LIMITS.entries + 1
    const first = this.sql
      .exec<{ seq: number; bytes: number }>(
        `SELECT seq, COALESCE(octet_length(body), 0) AS bytes FROM entries
         WHERE seq IN (SELECT value FROM json_each(?)) ORDER BY seq DESC`,
        JSON.stringify(also),
      )
      .toArray()
    const rest = this.sql
      .exec<{ seq: number; bytes: number }>(
        `SELECT seq, COALESCE(octet_length(body), 0) AS bytes
         FROM json_each(?) AS about CROSS JOIN entries AS said
         WHERE said.seq IN (
           SELECT seq FROM entries
           WHERE path = ? AND ref IS about.value ->> 0 AND seq > about.value ->> 1 AND seq <= ?
             AND ${TELLING} AND type <> 'mark'
           ORDER BY seq DESC LIMIT ?)
         ORDER BY about.value ->> 2
                  AND ROW_NUMBER() OVER (PARTITION BY about.key ORDER BY seq DESC) = 1 DESC,
                  seq DESC
         LIMIT ?`,
        JSON.stringify(about),
        path,
        upto,
        enough,
        enough,
      )
      .toArray()
    const newest = [...first, ...rest]
    const fit = fitting(
      newest.map((row) => row.bytes),
      FILE_VIEW_LIMITS.entries,
      FILE_VIEW_LIMITS.bytes,
    )
    const entries = this.sql
      .exec<Entry>(
        `SELECT ${ENTRY} FROM entries WHERE seq IN (SELECT value FROM json_each(?)) ORDER BY seq`,
        JSON.stringify(newest.slice(0, fit).map((row) => row.seq)),
      )
      .toArray()
    return { entries, cut: fit < newest.length }
  }

  // A task that a link can see, and what was said about it. A link to that task alone can't read the
  // ones it needs, so what those came to is here too.
  private thread(scope: Scope, seq: number): TaskThread | null {
    const path = this.taskPath(seq)
    if (path === null || !inScope(scope.folder, path)) return null
    if (scope.task !== null && scope.task !== seq) return null
    const upto = this.head().seq
    const [task] = this.tasks(path, {
      since: seq - 1,
      upto,
      bodyChars: LIMITS.pageBytes,
      leases: this.leases(),
      only: [seq],
    })
    if (!task) return null
    const ended = scope.task === null ? [] : this.endings(scope)
    const { entries, cut } = this.said(
      path,
      upto,
      [[seq, seq, true]],
      ended.filter((end) => inScope(scope.folder, end.path)).map((end) => end.seq),
    )
    return { path, head: this.headFor(scope), task, entries, omitted: { entries: cut } }
  }

  readTask(auth: Auth, seq: number): Result<TaskThread> {
    const link = this.authorize(auth, ALL, true)
    const thread = link && this.thread(link, seq)
    if (!thread) return { ok: false, problem: NOT_FOUND }
    return ok(thread, { alone: link.task !== null })
  }

  writeFile(
    auth: Auth,
    path: string,
    body: string,
    conditions: { ifMatch?: string | undefined; ifNoneMatch?: string | undefined },
  ): Result<WriteResult> {
    const link = this.authorize(auth, ['w'])
    if (!link || !inScope(link.folder, path)) return { ok: false, problem: NOT_FOUND }
    const { ifMatch, ifNoneMatch } = conditions
    if (ifMatch === undefined && ifNoneMatch === undefined) {
      return fail(
        428,
        'precondition_required',
        'Send If-Match with the ETag to update, or If-None-Match: * to create.',
      )
    }
    const current = this.fileState(path, this.head().seq)
    if (ifNoneMatch !== undefined && current) {
      return fail(412, 'precondition_failed', 'The file already exists.')
    }
    if (
      ifMatch !== undefined &&
      !(current && etagMatches(ifMatch, current.write.contentHash ?? ''))
    ) {
      return fail(412, 'precondition_failed', 'The file has changed. Read it again for its ETag.')
    }
    if (!current && this.liveFiles().length >= LIMITS.files) {
      return fail(409, 'workspace_full', `A workspace holds at most ${LIMITS.files} files.`)
    }
    if (this.logFull()) return this.full()
    const contentHash = sha256(body)
    // A body the workspace already holds, under any path, costs nothing more.
    const known =
      this.sql.exec(`SELECT 1 FROM bodies WHERE content_hash = ?`, contentHash).toArray().length > 0
    const bytes = known ? 0 : utf8Bytes(body)
    const refused = this.overBudget<WriteResult>(bytes)
    if (refused) return refused
    const { version } = this.sql
      .exec<{ version: number }>(
        `SELECT COALESCE(MAX(version), 0) + 1 AS version FROM entries
         WHERE path = ? AND type IN ('write', 'delete')`,
        path,
      )
      .one()
    if (!known) this.sql.exec(`INSERT INTO bodies VALUES (?, ?)`, contentHash, body)
    this.spend(bytes)
    const entry = this.seal(
      { path, type: 'write', author: link.id, ref: null, body: null, version, contentHash },
      body,
      current,
    )
    return ok({ entry }, { created: !current })
  }

  deleteFile(auth: Auth, path: string, ifMatch: string | undefined): Result<WriteResult> {
    const link = this.authorize(auth, ['w'])
    if (!link || !inScope(link.folder, path)) return { ok: false, problem: NOT_FOUND }
    const current = this.fileState(path, this.head().seq)
    if (!current) return { ok: false, problem: NOT_FOUND }
    if (ifMatch === undefined) {
      return fail(428, 'precondition_required', 'Send If-Match with the file’s ETag.')
    }
    if (!etagMatches(ifMatch, current.write.contentHash ?? '')) {
      return fail(412, 'precondition_failed', 'The file has changed. Read it again for its ETag.')
    }
    if (this.logFull()) return this.full()
    const entry = this.seal(
      {
        path,
        type: 'delete',
        author: link.id,
        ref: null,
        body: null,
        version: null,
        contentHash: null,
      },
      null,
      current,
    )
    return ok({ entry })
  }

  private savedAnswer(key: string, now: number) {
    const [row] = this.sql
      .exec<{ requestHash: string; response: string }>(
        `SELECT request_hash AS requestHash, response FROM idempotency
         WHERE key = ? AND created_at >= ?`,
        key,
        now - IDEMPOTENCY_MS,
      )
      .toArray()
    if (!row) return null
    const answer: SavedAnswer = JSON.parse(row.response)
    return { requestHash: row.requestHash, answer }
  }

  private replay({ seq, ...answer }: SavedAnswer): Result<AppendResult> {
    const entry = this.sql.exec<Entry>(`SELECT ${ENTRY} FROM entries WHERE seq = ?`, seq).one()
    return { ok: true, value: { entry, ...answer }, created: true, replayed: true }
  }

  append(auth: Auth, request: AppendInput, idempotencyKey: string | null): Result<AppendResult> {
    const now = Date.now()
    const requestHash = sha256(JSON.stringify(request))
    const tiers: Tier[] = ['lapse', 'mark'].includes(request.type) ? ['w'] : ['a', 'w']
    const link = this.authorize(auth, tiers, true)
    if (!link) {
      // The response that finishes a link's one task ends the link. An agent that lost the reply sends
      // it again, and has to hear that it arrived. Only a link to one task keeps answers under its
      // secret, so one that's there proves the link.
      const last =
        idempotencyKey !== null && request.type === 'response' && this.alive()
          ? this.savedAnswer(`${auth.secretHash}:${idempotencyKey}`, now)
          : null
      return auth.tier === 'a' && last?.requestHash === requestHash
        ? this.replay(last.answer)
        : { ok: false, problem: NOT_FOUND }
    }
    const allowed =
      link.task === null ||
      (TASK_LINK_TYPES.includes(request.type) && 'ref' in request && request.ref === link.task)
    if (!allowed || !this.reaches(link, request.path)) return { ok: false, problem: NOT_FOUND }

    const owner = link.task === null ? link.id : auth.secretHash
    const key = idempotencyKey === null ? null : `${owner}:${idempotencyKey}`
    if (key) {
      this.sql.exec(`DELETE FROM idempotency WHERE created_at < ?`, now - IDEMPOTENCY_MS)
      const prior = this.savedAnswer(key, now)
      if (prior) {
        if (prior.requestHash !== requestHash) {
          return fail(
            422,
            'idempotency_key_reused',
            'This Idempotency-Key was used for a different request.',
          )
        }
        return this.replay(prior.answer)
      }
    }
    const notTheirs = this.wrongAuthor(link, request.author)
    if (notTheirs) return fail(422, 'wrong_author', notTheirs)

    const file = this.fileState(request.path, this.head().seq)
    if (!file) return { ok: false, problem: NOT_FOUND }
    const ref = request.type === 'task' ? null : (request.ref ?? null)
    // The task's newest claim, its token and its end, when the request comes from whoever holds the task.
    let held: { claim: number; holder: string; token: string; ends: number } | null = null
    // What the entry says.
    let body = request.type === 'mark' ? null : (request.body ?? null)
    if (ref !== null) {
      const [task] = this.turned(request.path, {
        since: file.since,
        upto: Number.MAX_SAFE_INTEGER,
        // Enough of its first line to tell a question.
        bodyChars: SUMMARY_CHARS,
        only: [ref],
      })
      if (!task) {
        return fail(422, 'invalid_ref', `Entry ${ref} is not a task in ${request.path}.`)
      }
      if (!isUnfinished(task) && request.type !== 'comment') {
        return fail(409, 'task_closed', `Task ${ref} is ${task.status}.`)
      }
      if (request.type === 'answer' && !this.awaitsAnswer(task)) {
        const detail = `Task ${ref} is ${task.status}, so it has nothing to answer. Post a comment instead.`
        return fail(409, 'not_stuck', detail)
      }
      if (request.type === 'lapse' && task.status !== 'claimed') {
        return fail(409, 'not_claimed', `Task ${ref} is ${task.status}, so nobody holds it.`)
      }
      // Only the token proves who holds a lease. Most authors are labels, and two agents can share one.
      // Being signed by the holder is enough for a comment, which can do no more than renew it.
      const guarded = !['comment', 'cancel', 'answer', 'lapse', 'mark'].includes(request.type)
      const [lease] = this.sql
        .exec<{ token: string; ends: number }>(`SELECT token, ends FROM leases WHERE task = ?`, ref)
        .toArray()
      if (lease) {
        const holder = task.holder ?? ''
        const { token, ends } = lease
        const theirs =
          'token' in request
            ? request.token === token
            : request.type === 'comment' && request.author === holder
        if (theirs) {
          held = { claim: task.turn.seq, holder, token, ends }
        } else if (guarded) {
          const until = new Date(ends).toISOString().slice(11, 16)
          return {
            ok: false,
            problem: {
              status: 409,
              code: 'task_claimed',
              detail: `${holder} holds task ${ref} until ${until} UTC. Its holder renews or finishes it with the token from its claim.`,
              holder,
              retryAfterMs: Math.max(0, ends - now),
            },
          }
        }
      }
      // Someone ended the last claim, so a token can only be from that one or an older one. A script
      // that still renews it would take the task straight back.
      if (task.turn.type === 'lapse' && !ranOut(task.turn) && 'token' in request) {
        const detail = `${task.turn.author} ended the claim on task ${ref} and says why in entry ${task.turn.seq}. To take the task again, claim it without a token.`
        return fail(409, 'not_claimed', detail)
      }
      // A stuck task can be blocked too, by work found since. Whoever holds one keeps it.
      if (task.waitingFor.length > 0 && task.status !== 'claimed' && guarded) {
        const needed = task.waitingFor.map((seq) => `#${seq}`).join(', ')
        return fail(409, 'task_waiting', `Task ${ref} can't start until ${needed} is finished.`)
      }
      const { done, total } = task.steps
      if (request.type === 'step' && done >= total) {
        const detail =
          total > 0
            ? `Every step of task ${ref} is done. Finish it with a response.`
            : `Task ${ref} has no steps. Post a comment instead.`
        return fail(422, 'invalid_request', detail)
      }
      if (request.type === 'response' && done < total) {
        return fail(
          409,
          'steps_left',
          `Task ${ref} has ${done} of ${total} steps done. Next is “${this.stepName(ref, done)}”. Post a step entry for each one before the response.`,
        )
      }
      if (request.type === 'mark') {
        const { level = task.level, labels = task.labels } = request
        if (request.level === undefined && request.labels === undefined) {
          return fail(422, 'invalid_request', 'A mark needs a level, labels or both.')
        }
        body = markBody({ level, labels })
      }
    }
    const needs = request.type === 'task' ? needsOf(request.body) : []
    const blocks = request.type === 'task' ? blocksOf(request.body) : []
    if (needs.length > LIMITS.needs || blocks.length > LIMITS.needs) {
      const detail = `A task can need at most ${LIMITS.needs} others, and block at most ${LIMITS.needs}.`
      return fail(422, 'invalid_request', detail)
    }
    if (needs.length > 0 || blocks.length > 0) {
      // One outside the link's folder gets the same answer as one that isn't there.
      const missing = [...needs, ...blocks].find((seq) => {
        const path = this.taskPath(seq)
        return path === null || !inScope(link.folder, path)
      })
      if (missing !== undefined) {
        const verb = needs.includes(missing) ? 'need' : 'block'
        const detail = `A task can't ${verb} #${missing}, which is not a task this link can see.`
        return fail(422, 'invalid_ref', detail)
      }
      const waitingFor = (seq: number) =>
        this.sql
          .exec<{ tasks: string }>(`SELECT tasks FROM needs WHERE task = ?`, seq)
          .toArray()
          .flatMap(({ tasks }): number[] => JSON.parse(tasks))
          .filter((next) => this.unfinished(next))
      // Everything unfinished that this task would wait for, however far back.
      const before = new Set(needs.filter((seq) => this.unfinished(seq)))
      // A set hands over what is added to it on the way, so this follows every need to its end.
      // Only a task that blocks others can close a loop.
      if (blocks.length > 0) {
        for (const seq of before) for (const next of waitingFor(seq)) before.add(next)
      }
      const loop = blocks.find((seq) => before.has(seq))
      if (loop !== undefined) {
        const detail = `This task can't block #${loop}, because it would have to wait for #${loop} itself.`
        return fail(422, 'invalid_request', detail)
      }
      const full = blocks.find((seq) => waitingFor(seq).length >= LIMITS.needs)
      if (full !== undefined) {
        const detail = `Task ${full} already waits for ${LIMITS.needs} others, which is the most it can.`
        return fail(422, 'invalid_request', detail)
      }
    }
    // A renewal never brings the end forward, unless it says how long the lease is to last.
    const ends =
      request.type === 'claim' && request.minutes !== undefined
        ? now + request.minutes * 60_000
        : Math.max(now + this.leaseMs, held?.ends ?? 0)
    // A claim by the holder that says nothing only renews the lease, so the log has nothing to add. A
    // retry renews it again, which does no harm, so no answer is kept for one.
    if (request.type === 'claim' && held?.holder === request.author && !request.body) {
      const entry = this.sql
        .exec<Entry>(`SELECT ${ENTRY} FROM entries WHERE seq = ?`, held.claim)
        .one()
      const lease = this.hold(entry, held.token, ends)
      return ok({ entry, lease, ...this.overlaps(entry, link) }, { created: true })
    }
    if (this.logFull()) return this.full()
    const bytes = utf8Bytes(body ?? '')
    const refused = this.overBudget<AppendResult>(bytes)
    if (refused) return refused
    this.spend(bytes)

    const entry = this.seal(
      {
        path: request.path,
        type: request.type,
        author: request.author,
        ref,
        body,
        version: null,
        contentHash: null,
      },
      null,
    )
    const steps = request.type === 'task' ? stepsOf(request.body).length : 0
    if (steps > 0) this.sql.exec(`INSERT INTO steps VALUES (?, ?)`, entry.seq, steps)
    if (needs.length > 0) {
      this.sql.exec(`INSERT INTO needs VALUES (?, ?)`, entry.seq, JSON.stringify(needs))
    }
    // A view of the log as it was before this entry leaves it out, since it has no such task.
    for (const seq of blocks) {
      this.sql.exec(
        `INSERT INTO needs VALUES (?, ?)
         ON CONFLICT (task) DO UPDATE SET tasks = json_insert(tasks, '$[#]', ?)`,
        seq,
        JSON.stringify([entry.seq]),
        entry.seq,
      )
    }
    let answer: Omit<AppendResult, 'entry'> = { lease: null }
    if (request.type === 'claim') {
      const lease = this.hold(entry, held?.token ?? newClaimToken(), ends)
      answer = { lease, ...this.overlaps(entry, link) }
    } else if (held && (request.type === 'comment' || request.type === 'step')) {
      // A holder that says how the task is going is still at work on it.
      this.hold(entry, held.token, ends)
    }
    if (['stuck', 'response', 'cancel', 'lapse'].includes(request.type)) {
      this.sql.exec(`DELETE FROM leases WHERE task = ?`, ref)
      this.lookBy(now + SETTLE_MS)
    }
    if (key) {
      const saved: SavedAnswer = { seq: entry.seq, ...answer }
      this.sql.exec(
        `INSERT INTO idempotency VALUES (?, ?, ?, ?)`,
        key,
        requestHash,
        JSON.stringify(saved),
        now,
      )
    }
    return ok({ entry, ...answer }, { created: true })
  }

  // Holds the task that an entry is about until `ends`. A renewal keeps its token, so the holder never
  // has to swap one for another.
  private hold({ ref, author }: Pick<Entry, 'ref' | 'author'>, token: string, ends: number): Lease {
    this.sql.exec(`INSERT OR REPLACE INTO leases VALUES (?, ?, ?)`, ref, token, ends)
    this.setAlarm()
    return { holder: author, expiresAt: new Date(ends).toISOString(), token }
  }

  // The other claimed tasks that may change the same files as the one just claimed. Only running claims
  // are read, so a long log makes this no slower. The ones a link can't see are left out without a
  // word, which is all of them for a link to one task: a link that heard there was one could find out
  // what it changes, by claiming tasks of its own with one guess after another.
  private overlaps({ ref }: Entry, { folder, task }: Link): Pick<AppendResult, 'overlaps'> {
    if (task !== null) return {}
    const { body } = this.sql
      .exec<{ body: string }>(`SELECT body FROM entries WHERE seq = ?`, ref)
      .one()
    const files = changesOf(body)
    if (files.length === 0) return {}
    const scope = folder === null ? '' : `${folder}/`
    const claimed = this.sql.exec<{ seq: number; path: string; body: string }>(
      `SELECT seq, path, body FROM leases JOIN entries ON seq = task
       WHERE task <> ? AND substr(path, 1, ?) = ? AND body LIKE '%changes:%' ORDER BY task`,
      ref,
      scope.length,
      scope,
    )
    const overlaps: Overlap[] = []
    for (const { seq, path, body: other } of claimed) {
      // A claim can outlast its file.
      if (!overlap(files, changesOf(other)) || this.taskPath(seq) === null) continue
      overlaps.push({ seq, path, holder: this.holderOf(seq) })
      if (overlaps.length === CHANGES_LIMIT) break
    }
    return overlaps.length > 0 ? { overlaps } : {}
  }

  // Who made the newest claim on a task that someone holds.
  private holderOf(task: number): string {
    return this.sql
      .exec<{ author: string }>(
        `SELECT author FROM entries WHERE ref = ? AND type IN (${TURNS}) ORDER BY seq DESC LIMIT 1`,
        task,
      )
      .one().author
  }

  // Says in the log which claims have run out since it last did, which opens their tasks again and
  // tells the agents that wait on it. The alarm comes for this, and any request that comes first does
  // it too, so a late alarm holds nobody up. Even a full log takes these: nobody can claim a task in
  // one, so there are no more of them than there are running claims.
  private lapse(now: number): void {
    const over = this.sql
      .exec<{ task: number }>(`SELECT task FROM leases WHERE ends <= ? ORDER BY ends, task`, now)
      .toArray()
    if (over.length === 0) return
    this.sql.exec(`DELETE FROM leases WHERE ends <= ?`, now)
    // With their rows gone, nothing else says that it's time to look for news.
    this.lookBy(now)
    for (const { task } of over) {
      const path = this.taskPath(task)
      if (path === null) continue
      const body = `${this.holderOf(task)}'s claim ran out.`
      this.spend(utf8Bytes(body))
      this.seal(
        { path, type: 'lapse', author: SELF, ref: task, body, version: null, contentHash: null },
        null,
      )
    }
  }

  // A name on a link belongs to it: the link signs as nobody else, and nobody else signs as the name.
  // Returns what's wrong, if anything.
  private wrongAuthor(link: Link, author: string): string | null {
    if (link.name !== null) {
      if (author === link.name) return null
      return `This link is ${link.name}'s, and signs only as ${link.name}. If you aren't ${link.name}, ask for an append link of your own.`
    }
    if (isSelf(author)) return `Only the workspace itself signs as ${SELF}. Use another author.`
    const owner = this.linkNamed(author)
    return owner && `Only ${owner}'s own link can sign as ${owner}. Use another author.`
  }

  private linkNamed(name: string): string | null {
    const [row] = this.sql
      .exec<{ name: string }>(`SELECT name FROM links WHERE name = ?`, name)
      .toArray()
    return row?.name ?? null
  }

  private stepName(task: number, index: number): string {
    const { body } = this.sql
      .exec<{ body: string }>(`SELECT body FROM entries WHERE seq = ?`, task)
      .one()
    return stepsOf(body)[index] ?? ''
  }

  // The entries that ended the tasks which the ones in a link's scope need: the response or cancel
  // that finished each, or the delete that took its file away.
  private endings({ folder, task }: Scope): { seq: number; path: string }[] {
    const needed = this.sql
      .exec<{ task: number; tasks: string }>(`SELECT task, tasks FROM needs`)
      .toArray()
      .filter((row) => (task ? row.task === task : inScope(folder, this.taskPath(row.task) ?? '')))
      .flatMap(({ tasks }): number[] => JSON.parse(tasks))
    return this.sql
      .exec<{ seq: number; path: string }>(
        `SELECT seq, path FROM entries WHERE seq IN (
           SELECT COALESCE(
             (SELECT seq FROM entries
              WHERE ref = task.seq AND type IN (${TURNS}) AND type IN ('response', 'cancel')),
             (SELECT MIN(seq) FROM entries
              WHERE path = task.path AND seq > task.seq AND type = 'delete'))
           FROM json_each(?) AS need JOIN entries AS task ON task.seq = need.value)`,
        JSON.stringify(needed),
      )
      .toArray()
  }

  // The ones outside a link's folder. Any of them can open the task that waits, and the link sees that
  // one stop waiting, so their hashes tell it nothing more.
  private endsOutside(scope: Scope): number[] {
    if (scope.folder === null) return []
    return this.endings(scope)
      .filter(({ path }) => !inScope(scope.folder, path))
      .map(({ seq }) => seq)
  }

  // The condition that leaves a link to one task only its own part of the log: the task, what refers
  // to it and what ended the tasks it needs. Indexes lead to them all.
  private about(task: number, scope: Scope): { sql: string; args: (string | number | null)[] } {
    return {
      sql: `seq IN (
        SELECT value FROM json_each(?)
        UNION ALL
        SELECT seq FROM entries WHERE ref = ? AND type IN (${TURNS})
        UNION ALL
        SELECT seq FROM entries WHERE path = ? AND ref = ? AND ${TELLING})`,
      args: [
        JSON.stringify([task, ...this.endings(scope).map(({ seq }) => seq)]),
        task,
        this.taskPath(task),
        task,
      ],
    }
  }

  // A page stops at `limit` entries or LIMITS.pageBytes of their bodies, whichever comes first.
  // Entries outside the folder are sent as their hashes alone, so their bodies neither count nor leave
  // the database. A page of some types has only the ones from `endsOutside`, whatever their type: among
  // entries of one type, even a hash would say that there is one. A missing hash would say who wrote
  // it, so `except` leaves out none of them.
  private page(link: Scope, { path, type, except, after, limit }: LogQuery) {
    const scope = link.folder === null ? '' : `${link.folder}/`
    const about = link.task ? this.about(link.task, link) : null
    const only = `${about ? `AND ${about.sql}` : ''} ${path ? 'AND path = ?' : ''} ${
      type
        ? `AND (seq IN (SELECT value FROM json_each(?))
             OR (type IN (SELECT value FROM json_each(?)) AND substr(path, 1, ?) = ?))`
        : ''
    } ${except ? 'AND NOT (author = ? AND substr(path, 1, ?) = ?)' : ''}`
    const asked = [
      ...(about?.args ?? []),
      ...(path ? [path] : []),
      ...(type
        ? [JSON.stringify(this.endsOutside(link)), JSON.stringify(type), scope.length, scope]
        : []),
      ...(except ? [except, scope.length, scope] : []),
    ]
    // Rows are read one by one, so only the first that doesn't fit is read for nothing.
    const rows = this.sql.exec<Entry>(
      `SELECT seq, at, path, type, author, ref,
              CASE WHEN substr(path, 1, ?) = ? THEN body END AS body,
              version, content_hash AS contentHash, prev, hash
       FROM entries WHERE seq > ? ${only} ORDER BY seq LIMIT ?`,
      scope.length,
      scope,
      after,
      ...asked,
      limit,
    )
    const entries: LogItem[] = []
    let last = after
    let bytes = 0
    let cut = false
    for (const row of rows) {
      bytes += utf8Bytes(row.body ?? '')
      cut = entries.length > 0 && bytes > LIMITS.pageBytes
      if (cut) break
      entries.push(visible(row, link))
      last = row.seq
    }
    const head = this.headFor(link)
    // A page that ended before its limit and budget has seen everything up to the head, even
    // entries the filters skipped.
    const cursor = cut || entries.length === limit ? last : Math.max(after, head.seq)
    return { entries, cursor, head }
  }

  readLog(auth: Auth, query: LogQuery): Result<LogPage> {
    const link = this.authorize(auth, ALL, true)
    if (!link || (query.path && !this.reaches(link, query.path)))
      return { ok: false, problem: NOT_FOUND }
    return ok(this.page(link, query))
  }

  search(
    auth: Auth,
    query: { q: string; path?: string | undefined; limit: number },
  ): Result<SearchResults> {
    const link = this.authorize(auth)
    if (!link || (query.path && !inScope(link.folder, query.path))) {
      return { ok: false, problem: NOT_FOUND }
    }
    // Each word is quoted so FTS5 treats the query as plain text, not its query syntax.
    const match = query.q
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => `"${word.replaceAll('"', '""')}"`)
      .join(' ')
    if (!match) return ok({ results: [] })
    const scope = link.folder === null ? '' : `${link.folder}/`
    // Only the results' text is read, and only its opening, so the snippets cost the same however
    // long the bodies are. The folder is checked before any text is.
    const rows = this.sql
      .exec<{ path: string; seq: number | null; text: string }>(
        `SELECT path, seq, substr(text, 1, ?) AS text FROM search
         WHERE search MATCH ? AND substr(path, 1, ?) = ? ${query.path ? 'AND path = ?' : ''}
         ORDER BY rank LIMIT ?`,
        SNIPPET_SCAN,
        ...(query.path
          ? [match, scope.length, scope, query.path, query.limit]
          : [match, scope.length, scope, query.limit]),
      )
      .toArray()
    const find = finder(query.q)
    return ok({
      results: rows.map(({ path, seq, text }) => ({ path, seq, snippet: snippet(text, find) })),
    })
  }

  private links(): Link[] {
    return this.sql.exec<Link>(`SELECT ${LINK} FROM links ORDER BY created_at, id`).toArray()
  }

  // A link to one task works until the log says that the task is over.
  private works({ task }: Link): boolean {
    return task === null || this.unfinished(task)
  }

  listLinks(auth: Auth): Result<{ links: Link[] }> {
    const link = this.authorize(auth, ['w'])
    if (!link) return { ok: false, problem: NOT_FOUND }
    const links = this.links().filter(
      (other) => within(link.folder, other.folder) && this.works(other),
    )
    return ok({ links })
  }

  // The Worker asks for a link to one task under this name. During a deploy it can be ahead of an
  // object, and one from before those would ignore `task` and make a link to everything.
  createTaskLink(auth: Auth, request: NewLink): Result<Link> {
    return this.createLink(auth, request)
  }

  createLink(auth: Auth, request: NewLink): Result<Link> {
    const link = this.authorize(auth, ['w'])
    if (!link) return { ok: false, problem: NOT_FOUND }
    const folder = request.folder ?? link.folder
    if (!within(link.folder, folder)) {
      return fail(422, 'invalid_request', `The folder must be inside ${link.folder}.`)
    }
    // Only an append link's entries are all signed by whoever holds it: a write link also signs the
    // files it writes, with its ID.
    if (request.name !== null && request.tier !== 'a') {
      return fail(422, 'invalid_request', 'Only an append link can have a name.')
    }
    if (request.name !== null && isSelf(request.name)) {
      return fail(422, 'invalid_request', `${SELF} is the workspace's own name. Use another.`)
    }
    const owner = request.name === null ? null : this.linkNamed(request.name)
    if (owner) {
      return fail(422, 'invalid_request', `${owner} already has a link. Revoke it to make another.`)
    }
    const { id, tier, name, task = null } = request
    if (task !== null) {
      // Only an append link can do a task. A person's opens the reader, which needs the whole log.
      if (tier !== 'a' || name !== null) {
        return fail(422, 'invalid_request', 'Only an append link without a name can have a task.')
      }
      const path = this.taskPath(task)
      if (path === null || !inScope(folder, path)) {
        return fail(422, 'invalid_ref', `Entry ${task} is not a task this link can see.`)
      }
      if (!this.unfinished(task)) return fail(409, 'task_closed', `Task ${task} is finished.`)
    }
    // A link to a task that's over no longer works, so it doesn't count. Dropping those here is enough,
    // since `authorize` goes by the log.
    for (const old of this.links().filter((other) => !this.works(other))) {
      this.sql.exec(`DELETE FROM links WHERE id = ?`, old.id)
    }
    if (this.links().length >= LIMITS.links) {
      return fail(409, 'workspace_full', `A workspace has at most ${LIMITS.links} links.`)
    }
    const createdAt = new Date().toISOString()
    this.insertLink({ ...request, folder }, createdAt)
    return ok({ id, tier, folder, name, task, createdAt }, { created: true })
  }

  revokeLink(auth: Auth, linkId: string): Result<null> {
    const link = this.authorize(auth, ['w'])
    if (!link) return { ok: false, problem: NOT_FOUND }
    if (linkId === link.id) return fail(422, 'invalid_request', 'A link can’t revoke itself.')
    const target = this.links().find((other) => other.id === linkId)
    if (!target || !within(link.folder, target.folder) || !this.works(target)) {
      return { ok: false, problem: NOT_FOUND }
    }
    this.sql.exec(`DELETE FROM links WHERE id = ?`, linkId)
    this.sql.exec(`DELETE FROM push WHERE link = ?`, linkId)
    for (const socket of this.ctx.getWebSockets()) {
      const state: SocketState = socket.deserializeAttachment()
      if (state.linkId === linkId) this.end(socket, 1008, 'Link revoked')
    }
    return ok(null)
  }

  async subscribe(
    auth: Auth,
    { endpoint, keys }: PushSubscription,
    greet: boolean,
  ): Promise<Result<null>> {
    const link = this.authorize(auth)
    if (!link) return { ok: false, problem: NOT_FOUND }
    if (!pushKey(this.env)) {
      return fail(422, 'invalid_request', 'This server doesn’t send push notifications.')
    }
    const { count } = this.sql
      .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM push WHERE endpoint != ?`, endpoint)
      .one()
    // The link with the most gives up its oldest, so nobody can fill the workspace with one link and
    // keep the browsers of the others out.
    if (count >= LIMITS.subscriptions) {
      this.sql.exec(
        `DELETE FROM push WHERE rowid = (
           SELECT MIN(rowid) FROM push WHERE link = (
             SELECT link FROM push GROUP BY link ORDER BY COUNT(*) DESC, link = ? DESC LIMIT 1))`,
        link.id,
      )
    }
    this.sql.exec(
      `INSERT OR REPLACE INTO push VALUES (?, ?, ?, ?)`,
      endpoint,
      link.id,
      keys.p256dh,
      keys.auth,
    )
    this.sql.exec(
      `INSERT INTO look SELECT ?, ?, NULL WHERE NOT EXISTS (SELECT 1 FROM look)`,
      Date.now(),
      this.head().seq,
    )
    if (
      greet &&
      (await this.push({ endpoint, keys }, { text: GREETING, greeting: true })) !== 'sent'
    ) {
      // The page tells the person instead, so it has to know that nothing will arrive.
      this.sql.exec(`DELETE FROM push WHERE endpoint = ?`, endpoint)
      return fail(422, 'invalid_request', 'The push service didn’t take the message.')
    }
    return ok(null)
  }

  // Sends a browser one message, which is no use once the workspace has expired.
  private push(to: PushSubscription, message: Omit<PushMessage, 'id' | 'name'>) {
    const { id, name, expiresAt } = this.meta()
    const left = expiresAt ? Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000) : Infinity
    return deliver(
      to,
      JSON.stringify({ id, name: name ?? id, ...message } satisfies PushMessage),
      Math.min(PUSH_TTL_SECONDS, left),
      this.env.VAPID_KEY ?? '',
    )
  }

  // Brings the next look for news forward to `time`, if anyone has asked to hear it.
  private lookBy(time: number): void {
    const [look] = this.sql.exec<{ next: number | null }>(`SELECT next FROM look`).toArray()
    if (!look || (look.next !== null && look.next <= time)) return
    this.sql.exec(`UPDATE look SET next = ?`, time)
    this.setAlarm()
  }

  // Sends each subscribed browser what has happened in its link's folder since the last look. The
  // look is recorded before anything is sent, so an alarm that runs again repeats nothing, and
  // appends carry on while the push services answer.
  private async tell(): Promise<void> {
    const subscriptions = this.sql
      .exec<{ endpoint: string; p256dh: string; auth: string; folder: string | null }>(
        `SELECT endpoint, p256dh, auth, folder FROM push JOIN links ON links.id = push.link`,
      )
      .toArray()
    const [look] = this.sql.exec<{ seen: number }>(`SELECT seen FROM look`).toArray()
    if (!look || subscriptions.length === 0 || !pushKey(this.env)) {
      this.sql.exec(`DELETE FROM look`)
      this.setAlarm()
      return
    }
    const head = this.head().seq
    // A task that was finished by the last look has no news, so it's only counted.
    const files = this.liveFiles().map(({ path }) => {
      const { since } = this.fileState(path, head) ?? { since: 0 }
      const { left, done, cancelled } = this.tally(path, { since, upto: head })
      const only = [...left, ...this.ended(path, { since: Math.max(since, look.seen), upto: head })]
      const tasks = this.turned(path, { since, upto: head, bodyChars: SUMMARY_CHARS, only })
      return { path, tasks, total: left.length + done + cancelled }
    })
    // Nothing here reads `at` since the log alone says where a task stands. The code from before that
    // does, should a deploy be taken back.
    this.sql.exec(`UPDATE look SET at = ?, seen = ?, next = NULL`, Date.now(), head)
    this.setAlarm()

    await Promise.all(
      subscriptions.map(async ({ endpoint, p256dh, auth, folder }) => {
        const seen = files.filter(({ path }) => inScope(folder, path))
        const found = news(
          seen.flatMap(({ tasks }) => tasks),
          look.seen,
          seen.reduce((sum, { total }) => sum + total, 0),
        )
        if (!found) return
        const outcome = await this.push({ endpoint, keys: { p256dh, auth } }, { text: found.text })
        if (outcome === 'gone') this.sql.exec(`DELETE FROM push WHERE endpoint = ?`, endpoint)
      }),
    )
  }

  // The Worker forwards WebSocket upgrades here with the link already parsed into headers, and
  // the query it validated in the URL.
  override fetch(request: Request): Response {
    const tier = ALL.find((t) => t === request.headers.get('x-mdplane-tier'))
    const secretHash = request.headers.get('x-mdplane-secret-hash')
    const url = new URL(request.url)
    // /live is for the reader. A link to one task can only wait.
    const waits = url.pathname === '/wait'
    const link = tier && secretHash ? this.authorize({ tier, secretHash }, ALL, waits) : null
    if (!link) return new Response(null, { status: 404 })
    const after = Number(url.searchParams.get('after') ?? 0)
    if (waits) {
      return this.wait(link, {
        after,
        path: url.searchParams.get('path') ?? undefined,
        type: zEntryType.array().optional().parse(url.searchParams.get('type')?.split(',')),
        except: url.searchParams.get('except') ?? undefined,
        limit: Number(url.searchParams.get('limit')),
        until: Date.now() + Number(url.searchParams.get('wait')) * 1000 + POLL_GRACE_MS,
      })
    }

    if (this.open('live').length >= LIMITS.sockets) return new Response(null, { status: 429 })
    const { id: linkId, folder, task } = link
    const { client, server } = this.accept('live', { linkId, folder, task })
    // Sent before any new entry can be sealed, so the backlog and the live stream don't overlap.
    // A connection gets at most one page of the log. When there is more, it closes after that
    // page, and the client reconnects from the last entry it has, as after any drop.
    const backlog = this.page(link, { after, limit: LIMITS.backlog })
    for (const item of backlog.entries) server.send(JSON.stringify(item))
    if (backlog.cursor < backlog.head.seq) {
      this.end(server, MORE_BACKLOG, 'More to send: reconnect with after set to the last entry')
    }
    return new Response(null, { status: 101, webSocket: client })
  }

  // A long poll. A page with entries is the answer. Otherwise the poll waits on a hibernatable
  // socket while the Worker holds the request, so the object can sleep until an entry arrives.
  // An object that held the request itself would be billed for every second of the wait.
  private wait(link: Link, { limit, ...poll }: Poll & { limit: number }): Response {
    if (poll.path && !this.reaches(link, poll.path)) return new Response(null, { status: 404 })
    const page = this.page(link, { ...poll, limit })
    if (page.entries.length > 0) return Response.json(page)
    // Each waiting poll is a socket, and a socket to /live serves any number of readers for less.
    if (this.waiting().length >= LIMITS.polls) return new Response(null, { status: 429 })
    const { id: linkId, folder, task } = link
    const { client, server } = this.accept('poll', { linkId, folder, task, poll })
    // The page as it stands, which is the answer if nothing arrives.
    server.send(JSON.stringify(page))
    return new Response(null, { status: 101, webSocket: client })
  }

  private accept(kind: SocketKind, state: SocketState): { client: WebSocket; server: WebSocket } {
    const [client, server] = Object.values(new WebSocketPair())
    if (!client || !server) throw new Error('WebSocketPair is empty')
    this.ctx.acceptWebSocket(server, [kind])
    server.serializeAttachment(state)
    return { client, server }
  }

  // Some browsers report a close only once the connection itself ends, and Cloudflare holds that
  // open for seconds after the closing handshake. A live socket hears why first, so its client
  // can act at once. A poll's socket goes to the Worker, which reads only pages.
  private end(socket: WebSocket, code: number, reason: string): void {
    const [kind] = this.ctx.getTags(socket)
    if (kind === 'live' && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ close: { code, reason } } satisfies LiveClose))
    }
    socket.close(code, reason)
  }

  override webSocketMessage(): void {
    // The stream is one-way; anything a client sends is ignored.
  }

  private full<T>(): Result<T> {
    return fail(409, 'workspace_full', `A workspace's log holds at most ${LIMITS.entries} entries.`)
  }

  private insertLink(link: NewLink, createdAt: string): void {
    this.sql.exec(
      `INSERT INTO links (id, tier, folder, name, task, secret_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      link.id,
      link.task === undefined ? link.tier : TASK_TIER,
      link.folder,
      link.name,
      link.task ?? null,
      link.secretHash,
      createdAt,
    )
  }
}
