// A file's brief: the markdown at the top of the file, and its earlier versions.
import type { Entry } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { guard } from 'lit-html/directives/guard.js'
import { repeat } from 'lit-html/directives/repeat.js'
import { markdown } from '../markdown.ts'
import type { Session } from '../model.ts'
import { count } from './format.ts'
import { menu, type Show } from './parts.ts'

// Versions the picker lists, newest first. An agent that rewrites its brief all day makes hundreds.
const LISTED = 50

const bodyOf = (session: Session, write: Entry) =>
  session.bodies.get(write.contentHash ?? '') ?? null

const named = (write: Entry, show: Show) =>
  `Version ${write.version} (${show.day(write.at)} ${show.time(write.at)})`

const picker = (
  versions: Entry[],
  shown: Entry,
  show: Show,
  pick: (version: number | null) => void,
): TemplateResult =>
  html`<select
    aria-label="Version of the brief"
    .value=${String(shown.version)}
    @change=${(event: Event) => {
      if (!(event.target instanceof HTMLSelectElement)) return
      const version = Number(event.target.value)
      pick(version === versions.at(-1)?.version ? null : version)
    }}
  >
    ${repeat(
      versions.slice(-LISTED).toReversed(),
      (e) => e.seq,
      (e) =>
        html`<option value=${e.version ?? 1} ?selected=${e === shown}>${named(e, show)}</option>`,
    )}
  </select>`

export function brief(
  session: Session,
  versions: Entry[],
  // The version asked for, or none for the newest.
  picked: number | null,
  show: Show,
  { level, pick }: { level: number; pick: (version: number | null) => void },
): TemplateResult {
  const write = versions.find((e) => e.version === picked) ?? versions.at(-1)
  if (!write) return html`<p class="none">This file was deleted.</p>`
  const older = versions.length - LISTED
  return html`<div class="brief" tabindex="0" role="region" aria-label="Brief">
    <div class="brief-head">
      ${versions.length > 1 ? menu(picker(versions, write, show, pick)) : named(write, show)}
      ${older > 0 ? html`<span>${count(older)} older not listed</span>` : nothing}
    </div>
    <div class="md prose">${content(session, write, level)}</div>
  </div>`
}

// A version's body, fetched when it's first shown unless the session carries it.
function content(session: Session, write: Entry, level: number): unknown {
  const key = write.contentHash ?? undefined
  const body = bodyOf(session, write)
  if (body !== null) return guard([key, level], () => markdown(body, level, key))
  session.source?.want(write)
  const problem = session.source?.problem(write) ?? null
  if (!problem) return html`<p class="none">Loading this version…</p>`
  return html`<p class="none">${problem.message}</p>
    ${
      problem.retry
        ? html`<button
            type="button"
            class="btn btn-quiet btn-sm"
            @click=${() => session.source?.retry(write)}
          >
            Try again
          </button>`
        : nothing
    }`
}
