import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDriver } from './driver.mjs'
import { parseStep, parseSteps, StepError } from './steps.mjs'

test('width takes whole pixels from 280 to 2560, with or without px', () => {
  assert.deepEqual(parseStep('width 390'), { verb: 'width', px: 390, said: 'width 390' })
  assert.deepEqual(parseStep('width 320px'), { verb: 'width', px: 320, said: 'width 320px' })
  assert.equal(parseStep('width 280').px, 280)
  assert.equal(parseStep('width 2560').px, 2560)
  for (const said of ['width 279', 'width 2561', 'width 0']) {
    assert.throws(() => parseStep(said), error => error instanceof StepError && /from 280 to 2560 pixels/.test(error.message), said)
  }
  for (const said of ['width', 'width wide', 'width 390.5', 'width -390', 'width 390 900']) {
    assert.throws(() => parseStep(said), error => error instanceof StepError && /reads as width <px>, such as width 390/.test(error.message), said)
  }
})

test('offline and online take no words', () => {
  assert.deepEqual(parseStep('offline'), { verb: 'offline', said: 'offline' })
  assert.deepEqual(parseStep('online'), { verb: 'online', said: 'online' })
  assert.throws(() => parseStep('offline now'), /"offline" takes no words/)
  assert.throws(() => parseStep('online again'), /"online" takes no words/)
})

test('each width step resizes the window for the steps after it, and a second one changes it again', async () => {
  const widths = []
  const page = { resize: async px => { widths.push(px) }, quiet: async () => {}, sleep: async () => {} }
  const driver = createDriver({ page, site: 'http://localhost', dir: mkdtempSync(join(tmpdir(), 'legan-width-test-')), account: {}, control: null, live: false, timeout: 300 })
  for (const step of parseSteps(['width 390', 'width 320'])) await driver.run(step)
  assert.deepEqual(widths, [390, 320])
  assert.deepEqual(await driver.run(parseStep('width 1440')), { width: 1440 })
})
