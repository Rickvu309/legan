import { relative, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { LeaseLost, Refused, Revoked, Unreachable } from './api.mjs'
import { FileChanged, changedFiles, inside } from './files.mjs'
import { openReal } from './real-files.mjs'

export const SEND_MS = 5000
const SHOWN = 120
const AT_ONCE = 3
const AGAIN_MS = 300
const FILE_ID = /^file_\w+$/

export class NotSent extends Error {}
class NotKept extends Error {}

const quoted = name => {
  const line = name.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
  return JSON.stringify(line.length > SHOWN ? `${line.slice(0, SHOWN).toWellFormed()}…` : line)
}

const OWN = 'Name only files of your own folder, such as "plan.md" or "notes/plan.md", without the path of the folder itself.'
const NOTHING = 'So this call did nothing.'
const INSTEAD = 'You can write what matters into your text, or name the file in your next turn: Legan has it when this turn ends.'

const codeOf = error => error.code ?? error.cause?.code
const mayBeNewer = error => error instanceof FileChanged || codeOf(error) === 'ENOENT'
const isOver = error => [NotKept, LeaseLost, Revoked].some(kind => error instanceof kind)

function whyNot(error) {
  const code = codeOf(error)
  if (error instanceof FileChanged) return 'something still writes to it'
  if (error instanceof NotKept) return 'Legan no longer takes files from this turn'
  if (error instanceof LeaseLost) return 'this turn is over for Legan'
  if (error instanceof Revoked) return 'this computer is no longer connected to Legan'
  if (error instanceof Refused) return `Legan answered “${error.message}”`
  if (error instanceof Unreachable) return error.status >= 500 ? `Legan had a problem of its own (error ${error.status})` : 'this computer couldn’t reach Legan'
  if (code === 'ENOENT') return 'it was deleted or moved'
  if (code === 'NOT_REAL') return 'it is a link or not a plain file now'
  return `this computer couldn’t read it (${code ?? error.name})`
}

const tooLarge = name => new NotSent(`${quoted(name)} is over 50 MB, and Legan sends no file of that size. ${NOTHING}`)

const isText = value => typeof value === 'string' && value !== ''

export function partsWithFiles(args, field) {
  const parts = args?.[field]
  return Array.isArray(parts) ? parts.filter(part => Array.isArray(part?.files) && part.files.some(isText)) : []
}

async function isThere(cwd, name) {
  let file
  try { file = openReal(cwd, name) } catch (error) {
    if (error.code === 'ENOENT') return false
    if (error.code === 'NOT_REAL') throw new NotSent(`${quoted(name)} is a link or not a plain file, and Legan sends only plain files. ${NOTHING}`)
    throw error
  }
  await file.close()
  return true
}

export function filesFirst({ cwd, known, cache, skip = null, send, atOnce = AT_ONCE, ms = SEND_MS, log = () => {} }) {
  const sent = new Map()
  const everSent = new Set()

  async function pathOf(name, { cache: seen, skipped, notReal }) {
    const full = inside(cwd, name)
    if (!full || full === cwd) throw new NotSent(`${quoted(name)} is not a file that Legan may send. ${OWN} ${NOTHING}`)
    const path = relative(cwd, full).split(sep).join('/')
    const own = [...Object.keys(seen), ...skipped, ...notReal]
    const found = own.includes(path) ? [path] : await isThere(cwd, path) ? [] : own.filter(one => one.split('/').at(-1) === path)
    if (found.length > 1) throw new NotSent(`${quoted(name)} fits ${found.length} files. Name one of them: ${found.slice(0, 10).map(quoted).join(', ')}. ${NOTHING}`)
    const [one] = found
    if (one === undefined) {
      if (await isThere(cwd, path)) throw new NotSent(`${quoted(name)} is in your folder, but it is not among the files that Legan sends. It lies too deep, or there are too many files. ${NOTHING}`)
      return null
    }
    if (notReal.includes(one)) throw new NotSent(`${quoted(name)} is a link or not a plain file, and Legan sends only plain files. ${NOTHING}`)
    if (skipped.includes(one)) throw tooLarge(name)
    return one
  }

  function sending(path, sha) {
    const over = new AbortController()
    const { signal } = over
    const one = { waiting: 0, isSent: false, end: () => over.abort() }
    everSent.add(path)
    one.answer = send({ path, sha }, signal).catch(async error => {
      if (!(error instanceof Unreachable)) throw error
      await sleep(AGAIN_MS, null, { signal })
      return send({ path, sha }, signal)
    }).then(answer => {
      if (!answer.sha256) throw new NotKept('Legan did not keep the file.')
      if (answer.sha256 !== sha) throw new FileChanged('The file changed while it was sent.')
      one.isSent = true
      return answer
    })
    return one
  }

  function forget(key, one) {
    if (sent.get(key) === one) sent.delete(key)
  }

  async function idOf(path, sha, signal) {
    const key = `${sha} ${path}`
    let one = sent.get(key)
    if (!one) {
      one = sending(path, sha)
      sent.set(key, one)
      one.answer.catch(() => forget(key, one))
    }
    const left = Promise.withResolvers()
    const leave = () => left.reject(signal.reason)
    one.waiting++
    signal.addEventListener('abort', leave, { once: true })
    if (signal.aborted) leave()
    try {
      return await Promise.race([one.answer, left.promise])
    } finally {
      signal.removeEventListener('abort', leave)
      if (--one.waiting === 0 && !one.isSent) {
        forget(key, one)
        one.end()
      }
    }
  }

  async function shaNow(path) {
    const { changed, skipped } = await changedFiles(cwd, {}, cache(), skip)
    if (skipped.includes(path)) throw tooLarge(path)
    const sha = changed.find(one => one.path === path)?.sha
    if (!sha) throw Object.assign(new Error(`“${path}” is gone.`), { code: 'ENOENT' })
    return sha
  }

  async function newestId(path, sha, signal) {
    try {
      return await idOf(path, sha, signal)
    } catch (error) {
      if (!mayBeNewer(error)) throw error
      await sleep(AGAIN_MS, null, { signal })
      return idOf(path, await shaNow(path), signal)
    }
  }

  async function withIds(args, field, signal) {
    const parts = partsWithFiles(args, field)
    const look = await changedFiles(cwd, {}, cache(), skip)
    signal.throwIfAborted()
    const shaOf = new Map(look.changed.map(({ path, sha }) => [path, sha]))
    const ids = new Map()
    const todo = new Map()
    let isChecked = true
    for (const name of new Set(parts.flatMap(({ files }) => files.filter(isText)))) {
      const path = await pathOf(name, look)
      if (path === null) isChecked &&= FILE_ID.test(name)
      else if (known()[path] !== shaOf.get(path) || everSent.has(path)) todo.set(name, path)
    }
    const waiting = [...todo]
    const work = async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [name, path] = next
        try {
          const { fileId } = await newestId(path, shaOf.get(path), signal)
          ids.set(name, fileId)
        } catch (error) {
          waiting.length = 0
          if (error instanceof NotSent) throw error
          log(`couldn’t send ${quoted(path)} with a call: ${error.message}`)
          throw new NotSent(signal.aborted
            ? `Legan couldn’t send ${quoted(name)} within ${ms / 1000} seconds. ${NOTHING} ${INSTEAD}`
            : `Legan couldn’t send ${quoted(name)}, because ${whyNot(error)}. ${NOTHING}${isOver(error) ? '' : ` Try it again. ${INSTEAD}`}`, { cause: error })
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(atOnce, waiting.length) }, work))
    return { isChecked, args: { ...args, [field]: args[field].map(part => parts.includes(part) ? { ...part, files: part.files.map(name => ids.get(name) ?? name) } : part) } }
  }

  return {
    async prepared(args, field, signal) {
      const late = AbortSignal.timeout(ms)
      const until = AbortSignal.any([late, ...(signal ? [signal] : [])])
      const tooLate = Promise.withResolvers()
      const stop = () => tooLate.reject(new NotSent(`Legan couldn’t send the files of this call within ${ms / 1000} seconds. ${NOTHING} ${INSTEAD}`))
      until.addEventListener('abort', stop, { once: true })
      const work = withIds(args, field, until)
      work.catch(() => {})
      tooLate.promise.catch(() => {})
      try {
        return await Promise.race([work, tooLate.promise])
      } catch (error) {
        throw error instanceof NotSent ? error : new NotSent(`Legan couldn’t read the files of your folder. ${NOTHING} Try it again. ${INSTEAD}`, { cause: error })
      } finally { until.removeEventListener('abort', stop) }
    },
    before: (path, sha) => sent.get(`${sha} ${path}`)?.answer.catch(() => null) ?? null,
  }
}
