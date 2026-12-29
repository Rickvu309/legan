import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MAX_FILE } from '../files/files.ts'
import { ApiError, api } from '../remote/index.ts'
import { useUploads } from './uploads.ts'

type Uploads = ReturnType<typeof useUploads>

const files = api().files
const { upload } = files
afterEach(() => { files.upload = upload })

const sized = (name: string, size: number): File => Object.defineProperty(new File(['x'], name), 'size', { value: size })

function picks(): { add: Uploads['add']; listed: () => (string | undefined)[][]; sent: string[] } {
  const sent: string[] = []
  files.upload = async file => {
    const { name, size } = file as File
    sent.push(name)
    return { id: `file-${name}`, name, size }
  }
  let list: Uploads['files'] = []
  let add: Uploads['add'] | undefined
  function Picker() {
    add = useUploads({ kept: { files: list, change: fn => { list = fn(list) } } }).add
    return null
  }
  renderToStaticMarkup(createElement(Picker))
  assert.ok(add)
  return { add, listed: () => list.map(({ name, state, error }) => [name, state, ...(error ? [error] : [])]), sent }
}

test('a file over 50 MB is refused at once and not sent, and the files picked with it still go', async () => {
  const { add, listed, sent } = picks()
  add([sized('before.csv', 4), sized('film.pdf', MAX_FILE.bytes + 1), sized('after.csv', 4)])
  assert.deepEqual(listed(), [['before.csv', 'uploading'], ['film.pdf', 'failed', 'It’s larger than 50 MB. Choose a smaller file.'], ['after.csv', 'uploading']])
  await new Promise(done => setTimeout(done, 0))
  assert.deepEqual(listed(), [['before.csv', 'ready'], ['film.pdf', 'failed', 'It’s larger than 50 MB. Choose a smaller file.'], ['after.csv', 'ready']])
  assert.deepEqual(sent, ['before.csv', 'after.csv'])
})

test('a file of exactly 50 MB is sent, and one that fits takes the place of the refused one with its name', async () => {
  const { add, listed, sent } = picks()
  add([sized('film.pdf', 50 * 1024 * 1024 + 1)])
  add([sized('film.pdf', 50 * 1024 * 1024)])
  await new Promise(done => setTimeout(done, 0))
  assert.deepEqual([listed(), sent], [[['film.pdf', 'ready']], ['film.pdf']])
})

test('an upload that is refused without a sentence says that the upload failed', async () => {
  const { add, listed } = picks()
  files.upload = async () => { throw new ApiError({ code: 'http_500', message: 'Something went wrong on our side. Try again.', status: 500 }) }
  add([sized('plan.pdf', 4)])
  await new Promise(done => setTimeout(done, 0))
  assert.deepEqual(listed(), [['plan.pdf', 'failed', 'The upload failed. Attach the file again.']])
})

test('a refused upload says what to do next, and never shows the words meant for a program', async () => {
  const said = async (code: string, message = 'internal words') => {
    const { add, listed } = picks()
    files.upload = async () => { throw new ApiError({ code, message, status: 400 }) }
    add([sized('plan.pdf', 4)])
    await new Promise(done => setTimeout(done, 0))
    return listed()[0]?.[2]
  }
  assert.equal(await said('file_too_large'), 'It’s larger than 50 MB. Choose a smaller file.')
  assert.equal(await said('file_empty'), 'The file is empty. Choose another one.')
  assert.equal(await said('file_type_unsupported'), 'Legan can’t take this kind of file. Try a PDF.')
  for (const code of ['multipart_invalid', 'multipart_required', 'file_missing', 'too_many_files', 'idempotency_key_invalid']) assert.equal(await said(code), 'The upload failed. Attach the file again.', code)
  assert.equal(await said('database_busy', 'Legan is taking too long to answer. Try again in a minute.'), 'Legan is taking too long to answer. Try again in a minute.')
})
