// How the reader stands: whether it's live, and whether the history checks out. It's one quiet
// button until something is wrong, and it opens on the details.
import { LOG_LIMIT } from '@mdplane/contract/core'
import { html, nothing, type TemplateResult } from 'lit-html'
import { classMap } from 'lit-html/directives/class-map.js'
import type { LiveStatus, Session } from '../model.ts'
import { notifications } from '../notify.ts'
import type { Push } from '../push.ts'
import { count, plural } from './format.ts'
import type { Verdict } from './history-check.ts'

// How many entries are close enough to the most a workspace holds to say so.
const NEARLY = 0.8 * LOG_LIMIT

const TIERS = {
  r: 'Read: view, search and watch',
  a: 'Append: read and add to the log',
  w: 'Write: everything, including briefs and links',
} as const

export const LIVE = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  ended: 'Ended',
} as const

type Bad = Extract<Verdict, { at: number }>

const isBad = (verdict: Verdict): verdict is Bad =>
  verdict.state === 'broken' || verdict.state === 'changed'

const heading = ({ state, at }: Bad) => `History ${state} at #${at}`

// What the check found, as a sentence.
export function finding(verdict: Verdict, entries: number): string {
  switch (verdict.state) {
    case 'checking':
      return 'Checking the history…'
    case 'unsupported':
      return "This browser can't check the history."
    case 'ok':
      return `${entries === 1 ? 'The entry matches its hash' : `All ${count(entries)} entries match their hashes`}. Checked in your browser.`
    case 'broken':
      return `Entry #${verdict.at} doesn't match its hash, so it or an entry before it was edited.`
    case 'changed':
      return `Entry #${verdict.at} isn't the one this browser checked on an earlier visit, so the history was rewritten from there.`
  }
}

function note(verdict: Verdict, entries: number): string {
  if (verdict.state === 'checking') return 'Checking…'
  if (isBad(verdict)) return heading(verdict)
  if (entries >= NEARLY) return `${count(entries)} of ${count(LOG_LIMIT)} entries`
  return `${plural(entries, 'entry', 'entries')}${verdict.state === 'ok' ? ' checked' : ''}`
}

export function standing(
  session: Session,
  status: LiveStatus,
  verdict: Verdict,
  { id, open, toggle }: { id: string; open: boolean; toggle: () => void },
): TemplateResult {
  const entries = session.log.length
  const live = session.mode === 'live'
  return html`<button
    type="button"
    class=${classMap({ standing: true, 'is-bad': isBad(verdict), 'is-full': entries >= NEARLY })}
    aria-expanded=${String(open)}
    aria-controls=${open ? `${id}-details` : nothing}
    @click=${toggle}
  >
    <span class="live" data-status=${live ? status : 'recorded'}
      >${live ? LIVE[status] : 'Sample'}</span
    >
    <span class="standing-note">${note(verdict, entries)}</span>
  </button>`
}

// A link as the page shows it: where it points, with the key hidden.
export const maskedLink = (host: string, tier: string, workspaceId: string): TemplateResult =>
  html`<span class="masked"
    >${host}/${tier}/<b>${workspaceId}</b><span aria-hidden="true">.••••</span
    ><span class="visually-hidden">, key hidden</span></span
  >`

// Whoever turned them on is waiting for the first one, and only their device knows if it hid it.
const firstOne = (push: Push | null | undefined) =>
  push?.state === 'starting'
    ? 'Turning on, which can take half a minute.'
    : "One comes when you turn them on. If you didn't see it, check that this device lets your browser show them."

// Whether the page may call someone back to it, which only a live workspace has reason to.
function notificationsRow(
  push: Push | null | undefined,
  change: () => void,
): TemplateResult | typeof nothing {
  const state = notifications(push)
  if (!state) return nothing
  return html`<div>
    <dt>Notifications</dt>
    <dd>
      ${
        state === 'blocked'
          ? 'This browser blocks them for mdplane. Its settings for this site can allow them.'
          : html`When the work is done, an agent is stuck or a claim runs out,
              ${push && push.state !== 'failed' ? 'even with this page closed' : "if you're in another window"}.
              ${state === 'on' ? firstOne(push) : nothing}
              <button type="button" class="linkbtn" @click=${change}>
                ${state === 'on' ? 'Turn off' : 'Turn on'}
              </button>`
      }
    </dd>
  </div>`
}

export function details(
  session: Session,
  verdict: Verdict,
  {
    id,
    date,
    theme,
    notify,
  }: { id: string; date: (at: string) => string; theme: unknown; notify: () => void },
): TemplateResult {
  const last = session.log.at(-1)
  return html`<div class="details" id=${`${id}-details`}>
    <dl class="kv">
      <div>
        <dt>History</dt>
        <dd class=${isBad(verdict) ? 'is-bad' : nothing}>
          ${last ? finding(verdict, session.log.length) : 'No entries yet.'}
        </dd>
      </div>
      ${
        last
          ? html`<div>
              <dt>Latest hash</dt>
              <dd class="mono">${last.hash.slice(0, 16)}</dd>
            </div>`
          : nothing
      }
      <div>
        <dt>Your link</dt>
        <dd>
          ${TIERS[session.tier]}${session.person ? ` as ${session.person}` : ''}<br />${maskedLink(session.host, session.tier, session.workspaceId)}
        </dd>
      </div>
      ${
        session.expiresAt
          ? html`<div>
              <dt>Deletes itself</dt>
              <dd>${date(session.expiresAt)}, unless someone writes in it before then</dd>
            </div>`
          : nothing
      }
      ${session.mode === 'live' ? notificationsRow(session.push, notify) : nothing}
      ${
        theme
          ? html`<div>
              <dt>Colour theme</dt>
              <dd>${theme}</dd>
            </div>`
          : nothing
      }
    </dl>
  </div>`
}

// A history that doesn't check out is the one thing the reader shouts about.
export const alarm = (verdict: Verdict): TemplateResult | typeof nothing =>
  isBad(verdict)
    ? html`<p class="alarm" role="alert">
        <strong>${heading(verdict)}.</strong> ${finding(verdict, 0)}
      </p>`
    : nothing
