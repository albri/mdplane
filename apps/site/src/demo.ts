// /demo: the reader on the recorded sample session.
import { mountApp } from './app.ts'
import { sampleSession } from './sample.ts'

mountApp().load(await sampleSession())
