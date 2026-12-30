import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { startDownload } from './download.ts'

const FILE = { fileId: 'file_1', href: '/stored/file_1' }

async function pressed(t: TestContext, isBeside: boolean, answer: () => Promise<Blob>) {
  const did: string[] = []
  t.mock.method(URL, 'createObjectURL', () => 'blob:here')
  t.mock.method(URL, 'revokeObjectURL', (url: string) => { did.push('let go of ' + url) })
  const read = (id: string) => { did.push('asked for ' + id); return answer() }
  await startDownload(FILE, { save: href => { did.push('saved ' + href) }, missing: () => { did.push('said missing') } }, isBeside, read)
  return did
}

const refused = (status: number) => () => Promise.reject(Object.assign(new Error('refused'), { status }))

test('alone a download goes to the file’s address and asks nothing before it', async t => {
  assert.deepEqual(await pressed(t, false, refused(404)), ['saved /stored/file_1'])
})

test('beside others a file is asked for once, and what came is saved', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const did = await pressed(t, true, async () => new Blob(['plan']))
  assert.deepEqual(did, ['asked for file_1', 'saved blob:here'])
  t.mock.timers.tick(30_000)
  assert.deepEqual(did.slice(2), ['let go of blob:here'])
})

test('beside others a message says that the server doesn’t have the file, and nothing is saved', async t => {
  assert.deepEqual(await pressed(t, true, refused(404)), ['asked for file_1', 'said missing'])
})

for (const status of [0, 403, 500]) {
  test(`beside others a failure with status ${status} leaves the download to the browser`, async t => {
    assert.deepEqual(await pressed(t, true, refused(status)), ['asked for file_1', 'saved /stored/file_1'])
  })
}
