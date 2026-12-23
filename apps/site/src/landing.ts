// The landing page: the sample session playing in the reader and the model above it, the chain demo
// and the prompt to start with.
import { initChainDemo } from './chain-demo.ts'
import { initTheme } from './dom.ts'
import { initGetStarted } from './get-started.ts'
import { Model } from './model.ts'
import { sampleSession } from './sample.ts'
import { initStage } from './stage.ts'

initTheme()

const sample = await sampleSession()
const model = new Model(sample.log)
initStage(sample, (name) => model.orderOf(name))
initGetStarted()

if (globalThis.crypto?.subtle) initChainDemo(sample)
