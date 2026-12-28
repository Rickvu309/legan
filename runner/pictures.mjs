import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { LeaseLost, Revoked } from './api.mjs'
import { inOrder, promised } from './files.mjs'
import { PICTURE_FOLDER, isFolder, removeTree } from './place.mjs'

const PICTURE = /^\.git\/legan-pictures\/(picture-\d{1,2}\.[a-z]{3,4})$/
const MOST_BYTES = 20_000_000
const AT_ONCE = 4
const LONGEST_MS = 2 * 60 * 1000

const notHere = missing => `Legan couldn’t get ${missing.length === 1 ? 'one picture' : `${missing.length} pictures`} onto this computer, so ${missing.length === 1 ? 'this file is' : 'these files are'} not there, whatever the start of this message says:
${missing.map(path => `- ${path}`).join('\n')}
You have only the words under ${missing.length === 1 ? 'it' : 'them'}. Don’t guess what ${missing.length === 1 ? 'it shows' : 'they show'}. If the work depends on that, ask before you edit, and name in your report what you could not see.`

export async function withPictures(prompt, place, { pictures = [], fetchPicture, signal, log, picturesMs = LONGEST_MS }) {
  if (!pictures.length) return prompt
  const from = join(place.dir, 'pictures')
  const limit = AbortSignal.any([signal, AbortSignal.timeout(picturesMs)])
  let left = MOST_BYTES
  const get = async input => {
    const [, name] = PICTURE.exec(input?.path) ?? []
    const expected = promised(input)
    if (!name || !expected || typeof input.fileId !== 'string' || (left -= expected.size) < 0) throw new Error('the server named it in a way the runner cannot use')
    await fetchPicture(input.fileId, join(from, name), expected, limit)
  }
  const failed = error => {
    signal.throwIfAborted()
    if (error instanceof Revoked || error instanceof LeaseLost) throw error
    log(`couldn't get a picture: ${error.message}`)
    return false
  }
  mkdirSync(from, { mode: 0o700 })
  const got = await inOrder(pictures, AT_ONCE, input => get(input).then(() => true, failed), signal)
  signal.throwIfAborted()
  const given = got.includes(true) && await place.givePictures(from).then(() => true, failed)
  const missing = pictures.filter((_, at) => !given || !got[at]).map(({ path }) => String(path))
  return missing.length ? `${prompt}\n\n${notHere(missing)}` : prompt
}

export async function removePictures(dir) {
  if (!isFolder(dir)) return
  await removeTree(join(dir, 'pictures'))
  if (isFolder(join(dir, 'code')) && isFolder(join(dir, 'code/.git'))) await removeTree(join(dir, 'code/.git', PICTURE_FOLDER))
}
