import test from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setup } from './harness.mjs'
const LABEL = 'Checking the slides against your files'
for (let i = 0; i < 100; i++) test(`n${i}`, async t => {
  const { backend, start, home } = await setup(t)
  const { lines } = start()
  const run = backend.queueRun({ prompt: '[check] [then-deck]', folder: 'check-both' })
  try {
    await backend.until(() => backend.events(run.id).some(e => e.label === LABEL), 10000, 'the second check')
  } catch (error) {
    console.log(`STUCK ${JSON.stringify({ i, died: (() => { try { return readFileSync(join(home.tasks, 'check-both', '.died'), 'utf8') } catch (e) { return e.code } })(), copies: globalThis.copies?.slice(-3), status: run.status, lines, events: backend.events(run.id), uploads: run.uploads })}`)
    throw error
  }
  backend.askStop(run.id)
  await backend.settled(run.id)
})
