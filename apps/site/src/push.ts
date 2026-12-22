// Asks the browser for push messages about a workspace, so its news arrives with the page closed.
import type { Workspace } from '@mdplane/contract/core'
import { subscribe } from './api.ts'
import { saveLink } from './saved-links.ts'

export type Push = {
  // Whether news now comes by push, so the page has none to give.
  readonly on: boolean
  // Resolves to false if this browser refuses push. A server that can't take the subscription now is
  // no reason to give up on the others.
  start: () => Promise<boolean>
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

// Null where the browser or the server has no push. An iPhone has it only on the Home Screen.
export function pushFor(
  base: string,
  { id, pushKey, expiresAt }: Pick<Workspace, 'id' | 'pushKey' | 'expiresAt'>,
): Push | null {
  if (!pushKey || !('serviceWorker' in navigator) || !('PushManager' in window)) return null
  const options = { userVisibleOnly: true, applicationServerKey: pushKey }
  let on = false
  return {
    get on() {
      return on
    },
    async start() {
      on = false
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
        return false
      }
      try {
        await subscribe(base, subscription)
        on = true
        await saveLink(id, base, expiresAt)
      } catch {
        // The page's own notifications carry on, and the next visit asks again.
      }
      return true
    },
  }
}
