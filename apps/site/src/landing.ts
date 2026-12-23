// The landing page: a session playing in the picture at the top and the reader under it, the demos of
// claims and of the chain, and the prompt to start with.
import { initChainDemo } from './chain-demo.ts'
import { initClaimsDemo } from './claims-demo.ts'
import { initTheme } from './dom.ts'
import { initGetStarted } from './get-started.ts'
import { sampleSession } from './sample.ts'
import { initStage } from './stage.ts'

initTheme()

initGetStarted()
initClaimsDemo()
// Hashes need a secure page.
if (globalThis.crypto?.subtle) {
  // Side by side, so a press on one never waits for the other.
  await Promise.all([initStage(), sampleSession().then(initChainDemo)])
}
