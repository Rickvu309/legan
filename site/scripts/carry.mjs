import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const KEEP_MS = 24 * 60 * 60 * 1000
export const HISTORY = 20
const MAX_FILES = 3000
const ANSWER_MS = 30_000
const COMMIT = /^[0-9a-f]{40}$/
const HASHED = /[.-][\w-]{8,}\.(js|css|woff2|webp|png|svg|pdf)$/
export const isHashed = path => HASHED.test(path) && !path.includes('..')

export function hashedFiles(dist) {
  const out = []
  const walk = folder => {
    for (const name of readdirSync(folder)) {
      const file = join(folder, name)
      if (statSync(file).isDirectory()) walk(file)
      else {
        const path = '/' + relative(dist, file).split(sep).join('/')
        if (isHashed(path)) out.push(path)
      }
    }
  }
  walk(dist)
  return out.sort()
}

export const STORE = 'LEGAN_RELEASES'
export const STORE_HELP = `${STORE} names the folder that keeps the files of the live release and the one before it for the next deploy, ~/legan-releases when it is not set.`
export const storeOf = env => env[STORE] || join(env.HOME || homedir(), 'legan-releases')

export function sizeOf(store) {
  const files = join(store, 'files')
  const kept = existsSync(files) ? hashedFiles(files) : []
  return { files: kept.length, bytes: kept.reduce((sum, path) => sum + statSync(at(files, path)).size, 0) }
}

const at = (folder, path) => join(folder, ...path.split('/').filter(Boolean))

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

function put(file, write) {
  mkdirSync(dirname(file), { recursive: true })
  const half = `${file}.${process.pid}.half`
  write(half)
  renameSync(half, file)
}

const releaseIn = (store, commit) => join(store, 'releases', `${commit}.json`)

function keepFiles({ dist, store, paths }) {
  for (const path of paths) {
    const kept = at(join(store, 'files'), path)
    if (!existsSync(kept)) put(kept, half => copyFileSync(at(dist, path), half))
  }
}

export function keepBuild({ dist, store }) {
  const built = readJson(join(dist, 'version.json'))
  if (!COMMIT.test(built?.commit ?? '') || !built.files) return
  keepFiles({ dist, store, paths: Object.keys(built.files).filter(path => isHashed(path) && existsSync(at(dist, path))) })
}

export function lastKept(store) {
  const folder = join(store, 'releases')
  const [newest] = existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs) : []
  return newest ? readJson(newest) : null
}

function forget({ store, record, commits }) {
  const files = join(store, 'files')
  for (const path of existsSync(files) ? hashedFiles(files) : []) if (!Object.hasOwn(record, path)) rmSync(at(files, path), { force: true })
  const releases = join(store, 'releases')
  for (const name of readdirSync(releases)) if (!commits.includes(name.slice(0, -'.json'.length))) rmSync(join(releases, name), { force: true })
}

export class NotCarried extends Error {
  constructor(from, why, asked) {
    super(`Not carried from ${from}: ${why}`)
    Object.assign(this, { why, asked })
  }
}

export async function carry({ from, dist, store, now = Date.now(), fetch = globalThis.fetch, say = () => {}, live = null }) {
  const own = hashedFiles(dist)
  let asked = 0
  const get = async path => {
    asked++
    let res
    try {
      res = await fetch(new URL(path, from), { redirect: 'manual', signal: AbortSignal.timeout(ANSWER_MS) })
      if (res.status !== 429 && res.status < 500) return { status: res.status, ok: res.ok && !/text\/html/.test(res.headers.get('content-type') || ''), body: new Uint8Array(await res.arrayBuffer()) }
    } catch (error) {
      throw new NotCarried(from, `${path} did not answer (${error.cause?.code ?? error.message})`, asked)
    }
    const text = await res.text().catch(() => '')
    throw new NotCarried(from, `${path} answered ${res.status}${res.status === 429 && /\b1027\b/.test(text) ? ", Cloudflare's Error 1027: the daily limit is used up" : ''}`, asked)
  }

  if (!live) {
    const version = await get('/version.json')
    if (version.ok) {
      try {
        live = JSON.parse(new TextDecoder().decode(version.body))
      } catch {
        throw new NotCarried(from, '/version.json is not JSON', asked)
      }
      if ((!live?.files || typeof live.files !== 'object') && lastKept(store)) throw new NotCarried(from, '/version.json names no files, although a release from this computer is live', asked)
    } else if (lastKept(store)) throw new NotCarried(from, `/version.json answered ${version.status === 200 ? 'a page' : version.status}, although a release from this computer is live`, asked)
  }
  const previous = live?.files && typeof live.files === 'object' ? live.files : {}
  const commit = live?.commit ?? null
  const history = Array.isArray(live?.history) ? live.history.filter(entry => typeof entry?.commit === 'string') : []

  const its = COMMIT.test(commit ?? '') ? readJson(releaseIn(store, commit))?.own : null
  const isOwn = its ? path => its.includes(path) : () => true
  const listed = Object.entries(previous).filter(([path]) => isHashed(path))
  const wanted = [
    ...listed.filter(([path]) => isOwn(path)),
    ...listed.filter(([path, since]) => !isOwn(path) && now - Date.parse(since) < KEEP_MS).sort(([, a], [, b]) => Date.parse(b) - Date.parse(a)),
  ].filter(([path]) => !own.includes(path))
  const taken = wanted.slice(0, MAX_FILES)

  let bytes = 0
  let fetched = 0
  let gone = 0
  for (const [path] of taken) {
    const kept = at(join(store, 'files'), path)
    if (!existsSync(kept)) {
      const { ok, body } = await get(path)
      if (!ok) {
        gone++
        continue
      }
      put(kept, half => writeFileSync(half, body))
      fetched++
    }
    const file = at(dist, path)
    mkdirSync(dirname(file), { recursive: true })
    copyFileSync(kept, file)
    bytes += statSync(file).size
  }

  const stamp = new Date(now).toISOString()
  const record = {}
  for (const path of hashedFiles(dist)) record[path] = previous[path] ?? stamp
  const versionFile = join(dist, 'version.json')
  const current = readJson(versionFile) ?? {}
  const past = (commit && commit !== current.commit ? [{ commit, replaced: stamp }, ...history] : history).slice(0, HISTORY)
  writeFileSync(versionFile, JSON.stringify({ ...current, files: record, history: past }) + '\n')

  keepFiles({ dist, store, paths: Object.keys(record) })
  mkdirSync(join(store, 'releases'), { recursive: true })
  if (COMMIT.test(current.commit ?? '')) put(releaseIn(store, current.commit), half => writeFileSync(half, JSON.stringify({ commit: current.commit, own, files: record, history: past })))
  forget({ store, record, commits: [commit, current.commit] })

  const files = taken.length - gone
  const notes = [
    ...(fetched ? [`${fetched} fetched from ${from} because this computer had no copy`] : []),
    ...(gone ? [`${gone} the live release no longer has`] : []),
    ...(wanted.length > taken.length ? [`${wanted.length - taken.length} of the oldest left out, over the ${MAX_FILES} a release carries`] : []),
  ]
  say(`Carried ${files} files (${Math.round(bytes / 1024)} KB) from ${commit ? commit.slice(0, 7) : 'the live release'}${notes.length ? `, ${notes.join(', ')}` : ''}; ${Object.keys(record).length} hashed files in this release`)
  return { files, bytes, commit, record, history: past, asked }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const from = process.argv[2] ?? 'https://legan.app'
  let asked = 0
  try {
    ({ asked } = await carry({ from, dist: join(dirname(fileURLToPath(import.meta.url)), '..', 'dist'), store: storeOf(process.env), say: line => console.log(line) }))
  } catch (error) {
    if (!(error instanceof NotCarried)) throw error
    asked = error.asked
    console.log(`${error.message}. Nothing was uploaded`)
    process.exitCode = 1
  }
  console.log(`Asked ${from} ${asked} times`)
}
