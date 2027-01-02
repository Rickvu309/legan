import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { capture } from './checks.mjs'
import { inOrder, sha256 } from './files.mjs'
import { removeTree } from './place.mjs'
import { real } from './reach.mjs'
import { readReal } from './real-files.mjs'
import { redact } from './redact.mjs'
import { siteOf } from './site.mjs'

const CAMERA = join(import.meta.dirname, 'camera.mjs')
const VIEWS = { wide: { width: 1440, height: 900, scale: 1, mobile: false }, phone: { width: 390, height: 844, scale: 2, mobile: true } }
const LIMITS = { height: 8000, open: 10_000, serve: 120_000, load: 6_000, page: 12_000, all: 60_000, atOnce: 4 }
const MAC = process.platform === 'darwin'
const PLAYWRIGHT = MAC ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'
const KEY = /^(?:before|after)-\d{1,2}-(?:wide|phone)$/
const MOST_PAGES = 4
const MOST_BYTES = 8 * 1024 * 1024
const MOST_ROUNDS = 3
const MOST_NAMES = 50
const INSTALLED = ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge-stable', 'microsoft-edge']
const SHELL = /^chromium(_headless_shell)?-(\d+)$/
const PAGE = /\.html?$/i
const LOOKS = /\.(?:css|scss|sass|less|js|mjs|jsx|ts|tsx|vue|svelte|astro|mdx?|json|svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|mp4|webm)$/i
const PUBLIC = /^(?:.*\/)?(?:public|static|dist|www)\//
const ROUTE = /(?:^|\/)(?:pages|app|routes)\/(.+)\.(?:astro|tsx|jsx|ts|js|vue|svelte|mdx?)$/

const names = folder => { try { return readdirSync(folder) } catch { return [] } }

function fromPlaywright(root) {
  const found = names(root).filter(name => !MAC || name.startsWith('chromium_headless_shell-')).flatMap(name => { const [, shell, n] = SHELL.exec(name) ?? []; return n ? [{ folder: join(root, name), shell: !!shell, n: Number(n) }] : [] })
  return found.toSorted((a, b) => b.shell - a.shell || b.n - a.n).flatMap(({ folder }) =>
    names(folder).flatMap(name => ['chrome-headless-shell', 'headless_shell', 'chrome'].map(file => join(folder, name, file))).filter(file => existsSync(file)).map(file => ({ file, reads: [folder] })))
}

export function browsersHere(env = process.env) {
  const installed = (env.PATH ?? '').split(delimiter).filter(Boolean).flatMap(folder => INSTALLED.map(name => real(join(folder, name))))
  const own = [...new Set(installed)].filter(file => file && !file.startsWith('/snap/') && basename(file) !== 'snap').map(file => ({ file, reads: [] }))
  return [...fromPlaywright(env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), PLAYWRIGHT)), ...(MAC ? [] : own)]
}

const near = (page, asset) => dirname(page) === '.' || dirname(asset) === '.' || page.split('/')[0] === asset.split('/')[0]

async function pagesUsing(assets, head, { mine }) {
  const pages = new Set()
  let wanted = assets
  for (let round = 0; wanted.length && round < MOST_ROUNDS; round++) {
    const words = wanted.slice(0, MOST_NAMES)
    const said = await mine(['grep', '-lzIF', ...words.flatMap(path => ['-e', basename(path)]), head, '--', '*.html', '*.htm', '*.css', '*.js', '*.mjs']).catch(() => '')
    const found = said.split('\0').filter(Boolean).map(line => line.slice(head.length + 1)).filter(path => words.some(asset => asset !== path && near(path, asset)))
    for (const path of found) if (PAGE.test(path)) pages.add(path)
    wanted = found.filter(path => !PAGE.test(path) && !assets.includes(path))
    assets = [...assets, ...wanted]
  }
  return [...pages]
}

export function routeOf(path) {
  if (PAGE.test(path)) return path.replace(PUBLIC, '').replace(/(?:^|(?<=\/))index\.html?$/i, '')
  const [, route] = ROUTE.exec(path) ?? []
  if (!route || /[[\]$:]|(?:^|\/)[_.]|(?:^|\/)\+?(?:layout|route|error|loading|not-found|api)(?:\/|$)/.test(route)) return null
  const parts = route.split('/').filter(part => !/^\(.*\)$/.test(part))
  if (/^(?:index|\+?page)$/.test(parts.at(-1) ?? '')) parts.pop()
  else if (/(?:^|\/)app\//.test(path)) return null
  return parts.join('/')
}

const shows = ({ path }) => PAGE.test(path) || LOOKS.test(path)

async function changedPages(files, head, place, site) {
  const there = files.filter(({ change }) => change !== 'deleted')
  if (site) {
    const inside = there.filter(({ path }) => site.dir === '.' || path.startsWith(`${site.dir}/`)).map(({ path }) => site.dir === '.' ? path : path.slice(site.dir.length + 1))
    const own = inside.flatMap(path => { const route = routeOf(path); return route === null ? [] : [route] })
    return [...new Set([...own, ''])].map(path => ({ path, before: path, own: false }))
  }
  const own = there.filter(({ path }) => PAGE.test(path)).map(({ path, from, change }) => ({ path, before: change === 'added' ? null : from ?? path, own: true }))
  const used = await pagesUsing(files.flatMap(({ path, from }) => [path, from]).filter(path => path && LOOKS.test(path)), head, place)
  return [...own, ...used.filter(path => !own.some(page => page.path === path)).map(path => ({ path, before: path, own: false }))]
}

const COPY = MAC ? 'cp -Rpc' : 'cp -a --reflink=auto'
const PREPARE = `[ -z "$FROM" ] || ${COPY} "$FROM/home/." "$TO_HOME" || exit 1
while [ $# -gt 0 ]; do
  mkdir "$1" && { [ -z "$FROM" ] || ${COPY} "$FROM/code/." "$1"; } && GIT_INDEX_FILE="$TMPDIR/$1.index" git read-tree "$2" && GIT_INDEX_FILE="$TMPDIR/$1.index" git checkout-index -a -f --prefix="$PWD/$1/" || exit 1
  shift 2
done`

async function studio(place, sides, packages, { contained, signal, home, onKept, keepsIn }) {
  const dir = mkdtempSync(join(place.dir, 'aside-pictures-'))
  keepsIn(dir)
  const [code, temp, ownHome] = ['code', 'tmp', 'home'].map(name => join(dir, name))
  for (const folder of [code, temp, ownHome]) mkdirSync(folder)
  const own = { dir, code, temp, ownHome, reads: place.reads }
  const start = contained(PREPARE, {
    folder: code, temp, ownHome, hidden: [home.home], reads: [...place.reads, place.own, ...(packages ? [packages] : [])], words: sides.flatMap(({ side, commit }) => [side, commit]),
    env: { ...place.env, GIT_WORK_TREE: code, FROM: packages ?? '', TO_HOME: ownHome },
  })
  const { ok, stderr } = await capture(start, { timeout: LIMITS.serve, signal, onKept, receipts: home.ends })
  signal.throwIfAborted()
  if (!ok) throw new Error(`Couldn’t prepare the pages: ${redact(stderr).slice(0, 300)}`)
  return own
}

const BESIDE = 'mkfifo "$TMPDIR/to" "$TMPDIR/from" && { "$1" "$2" "$3" & } && shift 3 && exec "$@" 3<"$TMPDIR/to" 4>"$TMPDIR/from"'

async function freePorts(count) {
  const servers = await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const server = createServer().on('error', reject).listen(0, '127.0.0.1', () => resolve(server))
  })))
  const ports = servers.map(server => server.address().port)
  await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
  return ports
}

export function findsItself({ file, args: [flag, profile, ...command], ...rest }, ports) {
  const rules = [
    profile, '(allow mach-lookup (global-name "org.chromium.Chromium.MachPortRendezvousServer.@PID@"))',
    ...ports.map(port => `(allow network-bind network-inbound (local ip "localhost:${port}"))`),
  ].join('\n').replaceAll("'", () => `'\\''`).replace('@PID@', () => `'"$$"'`)
  return { ...rest, file: '/bin/sh', args: ['-c', `exec ${file} ${flag} '${rules}' "$0" "$@"`, ...command] }
}

function startOnMac(asked, [{ file, reads }], place, { contained, home }) {
  const ports = asked.sides.map(({ port }) => port)
  const browser = [file, ...asked.args, '--no-sandbox', '--use-mock-keychain', '--disable-crash-reporter', `--user-data-dir=${join(real(place.temp), 'browser')}`, '--remote-debugging-pipe', 'about:blank']
  return findsItself(contained(BESIDE, {
    folder: place.code, temp: place.temp, ownHome: place.ownHome, hidden: [home.home], ports, reads: [...place.reads, process.execPath, CAMERA, ...reads], words: [process.execPath, CAMERA, JSON.stringify({ ...asked, beside: true }), ...browser],
  }), ports)
}

async function photographed(wanted, browsers, place, site, context) {
  const { signal, contained, home, onKept } = context
  const ports = MAC ? await freePorts(wanted.length) : []
  const sides = wanted.map((side, n) => ({ ...side, ...(MAC && { port: ports[n] }) }))
  const asked = {
    browsers: browsers.map(({ file }) => file), sides, site, views: VIEWS, limits: LIMITS,
    args: ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--disable-extensions', '--disable-background-networking', '--disable-dev-shm-usage', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  }
  const start = MAC ? startOnMac(asked, browsers, place, context) : contained('exec "$1" "$2" "$3"', {
    folder: place.code, temp: place.temp, ownHome: place.ownHome, hidden: [home.home], reads: [...place.reads, process.execPath, CAMERA, ...browsers.flatMap(({ reads }) => reads)], words: [process.execPath, CAMERA, JSON.stringify(asked)],
  })
  await capture(start, { timeout: LIMITS.all + 2 * LIMITS.serve + LIMITS.open, signal, onKept, receipts: home.ends })
  signal.throwIfAborted()
  const { shots = [], why, said, unbuilt } = JSON.parse(String(readReal(place.temp, 'pictures/shots.json', 1024 * 1024)))
  if (why) throw Object.assign(new Error(why), { why: ['no_browser', 'not_served'].includes(why) ? why : 'failed', said })
  return { shots: new Map(shots.map(shot => [shot.key, kept(shot, place)])), unbuilt: unbuilt === true }
}

const whole = (value, most) => Number.isInteger(value) && value >= 0 && value <= most
const isJpeg = bytes => bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF

function kept({ key, name, width, height, marks, cut, late, empty, outside, missing, stuck }, place) {
  if (missing === true) return { missing: true }
  if (stuck === true || !KEY.test(key) || name !== `${key}.jpg` || width !== VIEWS[key.split('-').at(-1)].width || !height || !whole(height, LIMITS.height)) return { stuck: true }
  const bytes = readReal(place.temp, `pictures/${name}`, MOST_BYTES)
  if (!isJpeg(bytes)) return { stuck: true }
  const file = join(place.dir, name)
  writeFileSync(file, bytes, { mode: 0o600 })
  return {
    file, sha: sha256(bytes), width, height, marks: Array.isArray(marks) ? marks.slice(0, 40).map(mark => whole(mark, 1_000_000) ? mark : null) : [],
    ...(cut === true && { cut }), ...(late === true && { late }), ...(empty === true && { empty }), ...(outside === true && { outside }),
  }
}

async function compared(pages, { base, head }, browsers, place, site, packages, context) {
  const earlier = pages.filter(page => page.before !== null)
  const sides = [{ side: 'after', commit: head, pages: pages.map(({ path }) => path) }, ...(earlier.length ? [{ side: 'before', commit: base, pages: earlier.map(page => page.before) }] : [])]
  const own = await studio(place, sides, site && packages, context)
  const { shots, unbuilt } = await photographed(sides.map(({ side, pages: paths }) => ({ side, folder: join(real(own.code), side), pages: paths })), browsers, own, site, context)
  if (pages.every((_, n) => shots.get(`after-${n}-wide`)?.missing)) throw new Error('The site has none of the changed pages.')
  return pages.flatMap((page, n) => {
    const views = Object.keys(VIEWS).map(view => [view, { before: shots.get(`before-${earlier.indexOf(page)}-${view}`) ?? null, after: shots.get(`after-${n}-${view}`) ?? { stuck: true } }])
    if (views.some(([, { after: shot }]) => shot.missing)) return []
    const same = views.every(([, { before: old, after: shot }]) => shot.sha && shot.sha === old?.sha)
    return same && !page.own ? [] : [{ path: page.path, same, unbuilt, views }]
  })
}

async function sent(pages, { send, signal, transfers = 4 }) {
  const shots = pages.flatMap(({ views }) => views.flatMap(([, { before, after }]) => [before, after])).filter(shot => shot?.file)
  const ids = new Map(await inOrder(shots, transfers, async shot => [shot, (await send(`pictures/${basename(shot.file)}`, shot.file)).fileId], signal))
  signal.throwIfAborted()
  const shown = []
  for (const { path, same, unbuilt, views } of pages) {
    const all = views.map(([, shots]) => shots.after)
    const page = { path, ...(same && { same }), ...(unbuilt && { unbuilt }), ...Object.fromEntries(['stuck', 'late', 'empty', 'outside'].filter(fact => all.some(shot => shot[fact])).map(fact => [fact, true])) }
    for (const [view, shots] of views) {
      page[view] = {}
      for (const [side, shot] of Object.entries(shots)) {
        if (!shot?.file) continue
        const { width, height, marks, cut } = shot
        page[view][side] = { file: ids.get(shot), width, height, marks, ...(cut && { cut }) }
      }
    }
    shown.push(page)
  }
  return shown
}

const nameOf = ({ name, build, serve }) => [name, build ?? serve].filter(Boolean).join(': ')

export async function picturesOf(files, commits, place, packages, { step, ...context }) {
  const { repo, blocked, skipped, shared, signal, log, secrets = [] } = context
  const looks = files.filter(shows)
  if (!looks.length) return { none: 'no_page' }
  const given = repo.serve ? { name: null, dir: '.', build: null, out: [], serve: repo.serve } : null
  const site = given ?? await siteOf(looks.map(({ path }) => path), commits.head, place)
  const pages = await changedPages(files, commits.head, place, site)
  if (!pages.length) return { none: 'no_page' }
  if (process.platform === 'win32' || shared) return { none: 'not_here' }
  if (blocked || place.gone) return { none: 'no_sandbox' }
  if (skipped) return { none: 'failed' }
  const browsers = browsersHere()
  if (!browsers.length) return { none: MAC ? 'no_mac_browser' : 'no_browser' }
  const used = site && redact(nameOf(site), secrets).slice(0, 200)
  let own = null
  try {
    return await step(context, 'pictures', 'Taking pictures of the page', async () => {
      const found = await compared(pages.slice(0, MOST_PAGES), commits, browsers, place, site, packages, { ...context, keepsIn: dir => { own = dir } })
      if (!found.length) return { none: 'same' }
      return { shown: await sent(found, context), ...(used && { used }), ...(pages.length > MOST_PAGES && { more: pages.length - MOST_PAGES }) }
    }, ({ none }) => !none || none === 'same')
  } catch (error) {
    signal.throwIfAborted()
    log(`couldn't take pictures: ${error.message}`)
    return { none: error.why ?? 'failed', ...(error.why === 'not_served' && { ...(used && { used }), ...(error.said && { said: redact(String(error.said), secrets).slice(0, 300) }) }) }
  } finally {
    if (own) await removeTree(own).catch(() => {})
  }
}
