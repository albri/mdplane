// The landing page: a session playing in the picture at the top and the reader under it, the
// pictures that act out how it works, and the prompt to start with.
import { initChainDemo } from './chain-demo.ts'
import { initClaimsDemo } from './claims-demo.ts'
import { initTheme } from './dom.ts'
import { initGetStarted } from './get-started.ts'
import { initLinksDemo } from './links-demo.ts'
import { Director } from './play.ts'
import { sampleSession } from './sample.ts'
import { initStage } from './stage.ts'
import { initWorkspaceDemo } from './workspace-demo.ts'

initTheme()

initGetStarted()
// One picture at a time, even when a few are in view.
const director = new Director()
initWorkspaceDemo(director)
initLinksDemo(director)
initClaimsDemo(director)
// Hashes need a secure page.
if (globalThis.crypto?.subtle) {
  // Side by side, so a press on one never waits for the other.
  await Promise.all([initStage(), sampleSession().then(initChainDemo)])
}
