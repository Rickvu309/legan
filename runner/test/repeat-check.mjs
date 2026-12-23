import test from 'node:test'
import { setup } from './harness.mjs'
const LABEL = 'Checking the slides against your files'
for (let i = 0; i < 100; i++) test(`n${i}`, async t => {
  const { backend, start } = await setup(t)
  const { lines } = start()
  const run = backend.queueRun({ prompt: '[check] [then-deck]', folder: 'check-both' })
  try {
    await backend.until(() => backend.events(run.id).some(e => e.label === LABEL), 10000, 'the second check')
  } catch (error) {
    console.log(`STUCK ${JSON.stringify({ i, status: run.status, lines, events: backend.events(run.id), uploads: run.uploads })}`)
    throw error
  }
  backend.askStop(run.id)
  await backend.settled(run.id)
})
