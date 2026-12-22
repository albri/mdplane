// The landing page: the sample session playing in the reader and the model above it, the chain demo
// and the Try it dialog.
import { initChainDemo } from './chain-demo.ts'
import { initTheme } from './dom.ts'
import { Model } from './model.ts'
import { sampleSession } from './sample.ts'
import { initStage } from './stage.ts'
import { initTryIt } from './try-it.ts'

initTheme()

const sample = await sampleSession()
const model = new Model(sample.log)
initStage(sample, (name) => model.orderOf(name))
initTryIt()

if (globalThis.crypto?.subtle) initChainDemo(sample)
