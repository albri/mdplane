// Whether the page may call someone back to it, as a row of the reader's details. Only a live workspace
// has a reason to, so it comes with one, and the pages that show a recorded one never load it.
import { html, nothing, type TemplateResult } from 'lit-html'
import { notifications, switchNotifications } from '../notify.ts'
import type { Push } from '../push.ts'

// Whoever turned them on is waiting for the first one, and only their device knows if it hid it.
const firstOne = (push: Push | null) =>
  push?.state === 'starting'
    ? 'Turning on, which can take half a minute.'
    : "One comes when you turn them on. If you didn't see it, check that this device lets your browser show them."

export function notificationsRow(
  workspace: { id: string; name: string },
  push: Push | null,
  changed: () => void,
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
              <button
                type="button"
                class="linkbtn"
                @click=${() => void switchNotifications(workspace, push, changed)}
              >
                ${state === 'on' ? 'Turn off' : 'Turn on'}
              </button>`
      }
    </dd>
  </div>`
}
