// Asks the browser for push messages about a workspace, so its news arrives with the page closed.
import type { Workspace } from '@mdplane/contract/core'
import { getWorkspace, isGone, subscribe } from './api.ts'
import { saveLink, tidyLinks } from './saved-links.ts'

export type Push = {
  // Once it's on, news comes by push and the page has none to give. A browser's first subscription
  // can take half a minute.
  readonly state: 'off' | 'starting' | 'on' | 'failed'
  // Resolves to false if this browser refuses push. A server that can't take the subscription now is
  // no reason to give up on the others. `greet` has a first message sent at once.
  start: (greet?: boolean) => Promise<boolean>
}

// The DOM types leave out Trusted Types, so here the URL a policy makes is a string like any other.
type Policy = { createScriptURL: (input: string) => string }
declare global {
  interface Window {
    trustedTypes?: { createPolicy: (name: string, rules: Policy) => Policy }
  }
}

// The one script the browser runs that isn't part of a page. The content security policy lets no
// other string become a script's URL, and lets each policy be made once.
let url: string | undefined
function script(): string {
  url ??=
    window.trustedTypes
      ?.createPolicy('service-worker', { createScriptURL: () => '/sw.js' })
      .createScriptURL('') ?? '/sw.js'
  return url
}

// When the workspace of a link ends now, or undefined if the link has stopped working.
const endOf = (link: string) =>
  getWorkspace(link).then(
    ({ expiresAt }) => expiresAt,
    (error: unknown) => {
      if (isGone(error)) return undefined
      throw error
    },
  )

// Null where the browser or the server has no push. An iPhone has it only on the Home Screen.
export function pushFor(
  base: string,
  { id, pushKey, expiresAt }: Pick<Workspace, 'id' | 'pushKey' | 'expiresAt'>,
): Push | null {
  if (!pushKey || !('serviceWorker' in navigator) || !('PushManager' in window)) return null
  const options = { userVisibleOnly: true, applicationServerKey: pushKey }
  let state: Push['state'] = 'off'
  return {
    get state() {
      return state
    },
    async start(greet = false) {
      state = 'starting'
      let subscription: PushSubscription
      try {
        await navigator.serviceWorker.register(script())
        const { pushManager } = await navigator.serviceWorker.ready
        subscription = await pushManager.subscribe(options).catch(async () => {
          // One made with a key the server no longer has is in the way of a new one.
          await (await pushManager.getSubscription())?.unsubscribe()
          return pushManager.subscribe(options)
        })
      } catch {
        state = 'failed'
        return false
      }
      try {
        await subscribe(base, subscription, greet)
        state = 'on'
        await saveLink(id, base, expiresAt)
        await tidyLinks(endOf)
      } catch {
        if (state !== 'on') state = 'failed'
        // The page's own notifications carry on, and the next visit asks again.
      }
      return true
    },
  }
}
