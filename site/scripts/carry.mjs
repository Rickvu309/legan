import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PRODUCTS } from '../products.js'

export const KEEP_MS = 24 * 60 * 60 * 1000
export const HISTORY = 20
const PAGES = ['/', '/login', '/previous-release/issues', '/previous-release.missing']
const MAX_FILES = 400
const MAX_BYTES = 60 * 1024 * 1024
const HASHED = /[.-][\w-]{8,}\.(js|css|woff2|webp|png|svg)$/
const REFERENCE = /(?:["'`(<]|^)((?:\.{0,2}\/)?[\w./-]*?[\w-]+[.-][\w-]{8,}\.(?:js|css|woff2|webp|png|svg))(?=["'`)>]|$)/gm

export const isHashed = path => HASHED.test(path) && !path.includes('..')

export function references(text, from) {
  const found = new Set()
  for (const [, token] of text.matchAll(REFERENCE)) {
    const path = token.startsWith('/') ? token : token.startsWith('assets/') ? '/' + token : posix.join(posix.dirname(from), token)
    if (isHashed(path) && path.startsWith('/')) found.add(posix.normalize(path))
  }
  return [...found]
}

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

export async function carry({ from, apps = [], dist, now = Date.now(), fetch = globalThis.fetch, say = () => {} }) {
  const own = new Set(hashedFiles(dist))
  const get = path => fetch(new URL(path, from), { redirect: 'manual' })

  let previous = {}
  let commit = null
  let history = []
  const version = await get('/version.json')
  if (version.ok) {
    const body = await version.json()
    commit = body.commit ?? null
    if (body.files && typeof body.files === 'object') previous = body.files
    if (Array.isArray(body.history)) history = body.history.filter(entry => typeof entry?.commit === 'string')
  }

  const open = async page => {
    const res = await get(page)
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location')
    const app = to && apps.find(one => new URL(to, from).href === new URL(page, one).href)
    if (!app) return res
    try {
      return await fetch(new URL(page, app), { redirect: 'manual' })
    } catch (error) {
      say(`Could not read the live release's ${page} at ${app} (${error.message}): pages open during the deploy may reload`)
      return res
    }
  }

  const wanted = new Map()
  for (const [path, since] of Object.entries(previous)) {
    if (isHashed(path) && now - Date.parse(since) < KEEP_MS) wanted.set(path, since)
  }
  const stamp = new Date(now).toISOString()
  const queue = []
  for (const page of PAGES) {
    const res = await open(page)
    if (!/text\/html/.test(res.headers.get('content-type') || '')) continue
    for (const path of references((await res.text()) + '\n' + (res.headers.get('link') || ''), page)) queue.push(path)
  }

  const seen = new Set()
  const bodies = new Map()
  while (queue.length) {
    const path = queue.shift()
    if (seen.has(path)) continue
    seen.add(path)
    if (!wanted.has(path)) wanted.set(path, previous[path] ?? stamp)
    if (!/\.(js|css)$/.test(path)) continue
    const res = await get(path)
    if (!res.ok) continue
    const bytes = new Uint8Array(await res.arrayBuffer())
    bodies.set(path, bytes)
    queue.push(...references(new TextDecoder().decode(bytes), path))
  }

  let files = 0
  let bytes = 0
  for (const path of [...wanted.keys()].sort()) {
    if (own.has(path) || files >= MAX_FILES || bytes >= MAX_BYTES) continue
    let body = bodies.get(path)
    if (!body) {
      const res = await get(path)
      if (!res.ok || /text\/html/.test(res.headers.get('content-type') || '')) {
        wanted.delete(path)
        continue
      }
      body = new Uint8Array(await res.arrayBuffer())
    }
    const file = join(dist, ...path.split('/').filter(Boolean))
    if (!file.startsWith(dist + sep)) continue
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, body)
    files++
    bytes += body.length
  }

  const record = {}
  for (const path of hashedFiles(dist)) record[path] = wanted.get(path) ?? previous[path] ?? stamp
  const versionFile = join(dist, 'version.json')
  const current = existsSync(versionFile) ? JSON.parse(readFileSync(versionFile, 'utf8')) : {}
  const past = commit && commit !== current.commit ? [{ commit, replaced: stamp }, ...history] : history
  writeFileSync(versionFile, JSON.stringify({ ...current, files: record, history: past.slice(0, HISTORY) }) + '\n')
  say(`Carried ${files} files (${Math.round(bytes / 1024)} KB) from ${commit ? commit.slice(0, 7) : 'the live release'}; ${Object.keys(record).length} hashed files in this release`)
  return { files, bytes, commit, record, history: past.slice(0, HISTORY) }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const site = join(dirname(fileURLToPath(import.meta.url)), '..')
  const from = process.argv[2] ?? 'https://legan.app'
  const main = PRODUCTS.find(product => product.pages === '*')
  try {
    await carry({ from, apps: [main.address, main.nextAddress, ...main.oldAddresses].filter(Boolean), dist: join(site, 'dist'), say: line => console.log(line) })
  } catch (error) {
    console.log(`Could not read the live release from ${from} (${error.message}). Deploying without its files: pages open during the deploy reload instead.`)
  }
}
