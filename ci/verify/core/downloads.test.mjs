import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadsIn, freshDownload } from './downloads.mjs'
import { createDriver } from './driver.mjs'

const folder = () => mkdtempSync(join(tmpdir(), 'legan-downloads-test-'))

test('a folder that does not exist yet holds no downloads', () => {
  const dir = join(folder(), 'not-made-yet')
  assert.equal(downloadsIn(dir).size, 0)
  assert.equal(freshDownload(dir, 'pptx', new Map()), undefined)
})

test('the first download of a kind is fresh', () => {
  const dir = folder()
  const before = downloadsIn(dir)
  writeFileSync(join(dir, 'Plan.docx'), 'PK')
  assert.equal(freshDownload(dir, 'docx', before), 'Plan.docx')
  assert.equal(freshDownload(dir, 'pptx', before), undefined)
})

test('a file that was already there does not pass for a second download', () => {
  const dir = folder()
  writeFileSync(join(dir, 'Deck.pptx'), 'PK')
  const before = downloadsIn(dir)
  assert.equal(freshDownload(dir, 'pptx', before), undefined)
  writeFileSync(join(dir, 'Deck (1).pptx'), 'PK')
  assert.equal(freshDownload(dir, 'pptx', before), 'Deck (1).pptx')
})

test('a download written over the same name is fresh', () => {
  const dir = folder()
  const file = join(dir, 'Deck.pptx')
  writeFileSync(file, 'PK')
  utimesSync(file, new Date(1000), new Date(1000))
  const before = downloadsIn(dir)
  writeFileSync(file, 'PK again')
  assert.equal(freshDownload(dir, 'pptx', before), 'Deck.pptx')
})

test('a half written download is not a download', () => {
  const dir = folder()
  writeFileSync(join(dir, 'Deck.pptx.crdownload'), 'PK')
  assert.equal(freshDownload(dir, 'pptx', new Map()), undefined)
})

const driverIn = dir => {
  const page = { allowDownloads: async () => {}, sleep: ms => new Promise(done => setTimeout(done, ms)) }
  return createDriver({ page, site: 'http://localhost', dir, downloads: dir, account: {}, control: null, live: false, timeout: 300, downloadWait: 300 })
}

test('see-download does not accept the file an earlier download left in the folder', async () => {
  const dir = folder()
  const driver = driverIn(dir)
  await driver.run({ verb: 'downloads' })
  writeFileSync(join(dir, 'Deck.pptx'), 'PK')
  assert.equal((await driver.run({ verb: 'see-download', ext: 'pptx' })).file, join(dir, 'Deck.pptx'))
  await driver.run({ verb: 'downloads' })
  await assert.rejects(driver.run({ verb: 'see-download', ext: 'pptx' }), /timed out .* waiting for a new \.pptx download/)
  writeFileSync(join(dir, 'Deck (1).pptx'), 'PK')
  assert.equal((await driver.run({ verb: 'see-download', ext: 'pptx' })).file, join(dir, 'Deck (1).pptx'))
})
