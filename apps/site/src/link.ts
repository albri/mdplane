// A capability URL opened in a browser: the reader on the real workspace, kept live. The fragment
// says which file or folder is open.
import { isGone, isRateLimited, parseLink } from './api.ts'
import { mountApp } from './app.ts'
import { watch } from './live.ts'

const GONE =
  "This link doesn't work. It may be mistyped, revoked, or for a workspace that has expired."

const reader = mountApp({
  onPick: (scope) => {
    location.hash = encodeURIComponent(scope)
  },
})

// A fragment edited by hand may not decode, and then it names no file. Throwing would stop the
// reader from opening the workspace at all.
const scopeFromHash = () => {
  try {
    return decodeURIComponent(location.hash.slice(1))
  } catch {
    return ''
  }
}

async function main(): Promise<void> {
  const link = parseLink(location.href)
  if (!link) {
    reader.say('This page needs a workspace link.')
    return
  }
  const { name } = await watch(link, reader, {
    scope: scopeFromHash(),
    // The link was revoked or its workspace expired while the page was open.
    onStatus: (status) => {
      if (status === 'ended') reader.say(GONE)
    },
  })
  const title = () => {
    document.title = [reader.scope, name, 'mdplane'].filter(Boolean).join(' · ')
  }
  title()
  window.addEventListener('hashchange', () => {
    reader.show(scopeFromHash())
    title()
  })
}

main().catch((error: unknown) => {
  reader.say(
    isGone(error)
      ? GONE
      : isRateLimited(error)
        ? 'Too many requests on this link for now. Wait a minute, then reload the page.'
        : "Couldn't load this workspace. Check your connection and reload the page.",
  )
})
