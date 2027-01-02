import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { askEveryPair, everyAgent } from '../factory/talk-pairs.mjs'
import { createFilm } from './film.mjs'
import { createLook } from './look.mjs'
import { BOX, drawScript, layout, measureScript, notesOf, REMOVE, SCENE, svgOf, widthOfFrom, widthsFor } from './annotate.mjs'
import { downloadsIn, freshDownload } from './downloads.mjs'
import { readForward } from './forward.mjs'
import { notReady } from './ready.mjs'
import { readState } from './runs.mjs'
import { client } from './session.mjs'
import { serverSnapshot, workspaceAt, workspaceSlug } from './snapshot.mjs'
import { accountRunner, runnerBack, runnerLose, runnerRoot, runnerUp } from './runners.mjs'
import { LOCAL_ONLY, PLACES, nearest } from './steps.mjs'

const PLACE = `function () {
  const shown = el => el.getClientRects().length > 0
  const modals = [...document.querySelectorAll('[aria-modal="true"]')].filter(shown)
  const top = modals.at(-1)
  if (!top) return { modal: null }
  const label = top.getAttribute('aria-label') || document.getElementById(top.getAttribute('aria-labelledby') || '')?.innerText || ''
  const modal = (top.getAttribute('role') || 'dialog') + (label ? ' "' + label.trim().slice(0, 60) + '"' : '')
  if (top.contains(this)) return { modal, inModal: true }
  const r = this.getBoundingClientRect()
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return { modal, inModal: false, covered: !hit || !(hit === this || this.contains(hit)) }
}`

const shiftedClock = ms => `(() => {
  globalThis.__verifyShift = ${ms}
  if (globalThis.__verifyShifted) return
  globalThis.__verifyShifted = true
  const Real = Date
  const shift = () => globalThis.__verifyShift
  class Shifted extends Real {
    constructor(...args) { if (args.length === 0) super(Real.now() + shift()); else super(...args) }
    static now() { return Real.now() + shift() }
  }
  globalThis.Date = Shifted
})()`

export const APP_READY = '!!document.querySelector("#root .rail-ws, [data-look=factory] #root main, #root [data-chosen-from]")'
const TEXT_LEFT = `location.pathname === '/app/unsent' && document.querySelector('main')?.dataset.state === 'signed-in'`
const UNSENT_TEXT = `location.pathname === '/version.json' ? JSON.stringify(Object.entries(localStorage).filter(([key]) => key.startsWith('legan.drafts.'))) : ''`
const SESSION_STATUS = `location.pathname === '/version.json' ? fetch('/api/auth/session').then(answer => answer.status) : ''`
const WORKSPACE_COPY = `(async () => {
  if (location.pathname !== '/version.json') return ''
  const done = request => new Promise((ok, fail) => {
    setTimeout(() => fail(new Error('the browser did not open the stored copy')), 2000)
    request.onupgradeneeded = () => request.transaction.abort()
    request.onsuccess = () => ok(request.result)
    request.onerror = () => fail(request.error)
  })
  const out = []
  for (const { name } of await indexedDB.databases()) {
    const db = await done(indexedDB.open(name))
    for (const store of db.objectStoreNames) out.push(name, store, await done(db.transaction(store).objectStore(store).getAll()))
    db.close()
  }
  return JSON.stringify(out)
})()`
const RETRY_WITHIN = 45_000
export const SETTLED_RUN = ['done', 'failed', 'stopped', 'lost', 'waiting_input']
export const unlessLeaving = look => look().catch(error => {
  if (/Inspected target navigated or closed/.test(error.message)) return false
  throw error
})
const NAMED_ROLES = ['button', 'link', 'textbox', 'menuitem', 'tab', 'combobox', 'checkbox', 'switch', 'radio', 'option', 'heading', 'dialog', 'menuitemradio', 'menuitemcheckbox', 'listbox', 'searchbox']
const BROWSER_TODAY = "(d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'))(new Date())"

export function agentCallsSince(scratch, since, runner = null) {
  if (!scratch) return []
  const runners = join(scratch, 'runners')
  const ids = runner ? [runner] : existsSync(runners) ? readdirSync(runners) : []
  const files = [...(runner ? [] : [join(scratch, 'agent-calls.jsonl')]), ...ids.map(id => join(runners, id, 'agent-calls.jsonl'))]
  return files.filter(existsSync).flatMap(file => readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  })).filter(call => call?.filesAtStart && call.at >= since).sort((a, b) => a.at.localeCompare(b.at))
}

export function createDriver({ page, site: home, apps = null, dir, downloads, account, control, live, saveAccount, scratch = null, agent = null, model = null, cookieFile = null, newEmail = null, askCode = null, note = () => {}, timeout = 8000, downloadWait = 30_000, codeWait = 20_000 }) {
  const began = new Date().toISOString()
  const addresses = { site: home, ...apps }
  let site = home
  let link = null
  let computer = null
  let copyNumber = null
  const sessions = new Map()
  const seen = { mail: new Map(), telegram: 0 }
  let baseline = null
  let runsSeen = null
  let shotCount = 0
  let annotations = []
  let downloadDir = null
  let downloadedBefore = new Map()
  let liveRunner = null
  const pairedRunner = async () => {
    if (liveRunner) return liveRunner
    if (!account.session) throw new Error('no computer connected in this drive and no signed-in account to look one up for; run connect-computer first')
    liveRunner = await accountRunner({ site, token: account.session })
    note(`using throwaway runner ${liveRunner.id} (${liveRunner.name}), paired to this account in an earlier drive`)
    return liveRunner
  }
  const address = which => {
    if (!apps) throw new Error(live ? 'this drive knows one address; name the others with --app <name>=<origin>' : 'this stack has one address; start it with node ci/verify.mjs stack up --two-addresses')
    if (!addresses[which]) throw new Error(`${which} has no address of its own on this stack: it is not open in the product list`)
    return addresses[which]
  }
  const mine = verb => {
    if (!account.email) throw new Error(`sign in first; ${verb} works with the signed-in address`)
    return account.email
  }
  const linked = () => {
    if (!link) throw new Error('no link yet; copy-link, mail-link or telegram-link keeps one')
    return link
  }
  const slotted = text => text.replace(/\{([a-z-]+)\}/g, (whole, slot) => {
    if (PLACES.includes(slot)) return address(slot)
    if (slot !== 'path') return whole
    const { pathname, search } = new URL(linked())
    return pathname + search
  })
  const slug = () => {
    if (!account.slug) throw new Error('no workspace yet: start with sign-in, or pass --slug')
    return account.slug
  }
  const ask = async (route, body) => {
    const res = await fetch(`${control}${route}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    const answer = await res.json()
    if (answer.error) throw new Error(answer.error)
    return answer
  }
  const slowRun = live || agent === 'real'
  const waitFor = async (check, label, ms = timeout, every = 150) => {
    const end = Date.now() + ms
    for (;;) {
      if (await check()) return
      if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${label}`)
      await page.sleep(every)
    }
  }
  const namesOnScreen = async () => {
    const { nodes } = await page.cdp.send('Accessibility.getFullAXTree')
    return nodes.filter(n => !n.ignored && n.name?.value && NAMED_ROLES.includes(n.role?.value)).map(n => `${n.role.value} ${String(n.name.value).replace(/\s+/g, ' ').trim().slice(0, 60)}`)
  }
  const nearby = async wanted => nearest(wanted, await namesOnScreen())
  const within = async (id, scopeId) => {
    const { object } = await page.cdp.send('DOM.resolveNode', { backendNodeId: scopeId })
    const { object: node } = await page.cdp.send('DOM.resolveNode', { backendNodeId: id })
    const { result } = await page.cdp.send('Runtime.callFunctionOn', { objectId: node.objectId, functionDeclaration: 'function (scope) { return scope.contains(this) }', arguments: [{ objectId: object.objectId }], returnByValue: true })
    return result.value
  }
  const place = id => page.onNode(id, PLACE)
  const resolveAll = async (role, name, scope) => {
    const ids = (await page.nodesNamed(role, name)).map(n => n.backendDOMNodeId)
    if (scope) {
      const [region] = await page.nodesNamed(scope.role, scope.name)
      if (!region) return { ids: [], where: `in ${scope.role} "${scope.name}"`, missingScope: true }
      const inside = []
      for (const id of ids) if (await within(id, region.backendDOMNodeId)) inside.push(id)
      return { ids: inside, where: `in ${scope.role} "${scope.name}"`, skipped: ids.length - inside.length, scoped: true }
    }
    if (!ids.length) return { ids }
    const places = []
    for (const id of ids) places.push({ id, ...(await place(id)) })
    const modal = places.find(p => p.modal)?.modal
    if (!modal) return { ids }
    const inside = places.filter(p => p.inModal).map(p => p.id)
    if (inside.length) return { ids: inside, where: `in the open ${modal}`, skipped: ids.length - inside.length }
    const above = places.filter(p => !p.covered).map(p => p.id)
    return { ids: above, where: `above the open ${modal}`, skipped: ids.length - above.length, modal }
  }
  const pickedNote = (role, name, found) => {
    const parts = []
    if (found.ids.length > 1) parts.push(`${found.ids.length} ${role}s ${name.startsWith("~") ? `holding "${name.slice(1).trim()}"` : `named "${name}"`}${found.where ? ` ${found.where}` : ''}; took the first`)
    else if (found.skipped) parts.push(`took the ${role} ${found.where}`)
    if (found.skipped) parts.push(`${found.skipped} more ${found.scoped ? 'outside it' : 'behind it'} left alone`)
    return parts.join('; ')
  }
  let picked = ''
  let ranBefore = null
  const onScreen = async (role, name, ms = timeout, scope = null) => {
    const end = Date.now() + ms
    let found
    for (;;) {
      found = await resolveAll(role, name, scope)
      if (found.ids.length) {
        const note = pickedNote(role, name, found)
        if (note) picked = picked ? `${picked}; ${note}` : note
        return found.ids[0]
      }
      if (Date.now() > end) break
      await page.sleep(150)
    }
    if (found.missingScope) throw new Error(`no ${scope.role} named "${scope.name}" on screen after ${ms} ms to look in`)
    const close = nearest(name, (await namesOnScreen()).filter(n => n.startsWith(`${role} `)), 3)
    const hidden = found.skipped ? `; ${found.skipped} ${found.skipped === 1 ? 'is' : 'are'} ${found.modal ? `behind the open ${found.modal}` : `outside ${found.where.slice(3)}`}` : ''
    throw new Error(`no ${role} named "${name}" ${found.where ?? 'on screen'} after ${ms} ms${hidden}${close.length ? `; closest ${role}s: ${close.map(c => `"${c.slice(role.length + 1)}"`).join(', ')}` : ''}`)
  }
  const absent = async (role, name, scope = null) => {
    let found
    const look = async () => scope ? resolveAll(role, name, scope) : { ids: (await page.nodesNamed(role, name)).map(n => n.backendDOMNodeId) }
    try {
      await waitFor(async () => !(found = await look()).ids.length, `no ${role} named "${name}"`)
    } catch {
      const { nodes } = await page.cdp.send('Accessibility.getPartialAXTree', { backendNodeId: found.ids[0], fetchRelatives: false })
      const named = String(nodes.find(n => !n.ignored)?.name?.value ?? name).replace(/\s+/g, ' ').trim().slice(0, 80)
      throw new Error(`${found.ids.length === 1 ? 'a' : found.ids.length} ${role}${found.ids.length === 1 ? '' : 's'} named "${named}" ${found.where ?? 'on screen'} stayed for ${timeout} ms`)
    }
  }
  const fillNode = async (id, value) => {
    await page.pointer(id)
    await page.onNode(id, 'function () { if (this.select) this.select(); else { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r) } }')
    if (value === '') await page.press('Backspace')
    else await page.cdp.send('Input.insertText', { text: value })
  }
  const drawAnnotations = async crop => {
    const scene = await page.js(SCENE)
    const items = []
    for (const a of annotations) {
      const box = await page.onNode(a.id, BOX)
      const toBox = a.toId ? await page.onNode(a.toId, BOX) : undefined
      for (const [b, t] of [[box, a.target], [toBox, a.to]]) {
        if (b && (b.x + b.width <= 0 || b.y + b.height <= 0 || b.x >= scene.viewport.width || b.y >= scene.viewport.height)) throw new Error(`the ${a.kind} on ${t.role} "${t.name}" is outside the window, and annotations never scroll the page; crop the shot to it or scroll there first`)
      }
      items.push({ ...a, box, toBox })
    }
    const notes = items.filter(i => i.note).map(i => i.note)
    const words = [...new Set(notes.flatMap(note => note.trim().split(/\s+/)))]
    const widths = await page.js(measureScript([...words, ' ']))
    const plan = layout({ viewport: scene.viewport, crop, obstacles: scene.obstacles, items, widthOf: widthOfFrom(widthsFor(notes, widths)) })
    await page.js(drawScript(svgOf(plan, scene.viewport)))
    return { plan, scroll: scene.scroll }
  }
  const nextBase = name => `${String(++shotCount).padStart(2, '0')}-${name.replace(/[^a-z0-9-]+/gi, '-')}`
  const film = createFilm({ page, dir })
  const look = createLook({ page, dir, nextBase })
  const capture = async (name, targets = []) => {
    const base = nextBase(name)
    let clip
    if (targets.length) {
      const boxes = []
      for (const t of targets) {
        const id = await onScreen(t.role, t.name)
        await page.boxOf(id)
        boxes.push(await page.onNode(id, BOX))
      }
      const pad = 24
      const left = Math.max(0, Math.min(...boxes.map(b => b.x)) - pad)
      const top = Math.max(0, Math.min(...boxes.map(b => b.y)) - pad)
      const right = Math.max(...boxes.map(b => b.x + b.width)) + pad
      const bottom = Math.max(...boxes.map(b => b.y + b.height)) + pad
      clip = { x: left, y: top, width: right - left, height: bottom - top }
    }
    const drawn = annotations.length ? await drawAnnotations(clip ?? null) : null
    try {
      if (drawn?.plan.clip) clip = drawn.plan.clip
      const scroll = drawn?.scroll ?? (clip ? await page.js('({ x: scrollX, y: scrollY })') : null)
      await page.screenshot(join(dir, `${base}.png`), clip ? { ...clip, x: clip.x + scroll.x, y: clip.y + scroll.y } : undefined)
    } finally {
      if (drawn) await page.js(REMOVE)
    }
    writeFileSync(join(dir, `${base}.aria.txt`), await page.ariaSnapshot())
    if (!annotations.length) return { shot: `${base}.png` }
    writeFileSync(join(dir, `${base}.notes.md`), notesOf(annotations))
    annotations = []
    const crowded = drawn.plan.placed.filter(p => p.tier === 'covers content' || p.tier === 'covers an annotation')
    return { shot: `${base}.png`, ...(crowded.length ? { picked: crowded.map(p => `label ${p.number} ${p.tier}: no free spot near it; crop wider or annotate less`).join('; ') } : {}) }
  }
  const shot = async name => (await capture(name)).shot
  const places = new Map()
  const snapshotReader = async () => {
    const at = await page.js('location.href').catch(() => null)
    const workspace = await workspaceAt(site, await page.session(site), at)
    if (workspace) places.set(workspaceSlug(site, at), workspace)
    return async () => serverSnapshot(site, await page.session(site), { workspace })
  }
  const snapshot = async () => (await snapshotReader())()
  const write = async mutation => {
    const { status, data } = await client(site, await page.session(site)).json('POST', '/sync/mutations', { clientId: 'verify-elsewhere', mutations: [{ mutationId: randomBytes(8).toString('hex'), ...mutation }] })
    const result = data?.results?.[0]?.status
    if (status !== 200 || result !== 'applied') throw new Error(`the server answered ${status} ${result ?? ''} to a change of ${mutation.collection}`)
  }
  const revs = rows => new Map(rows.map(r => [`${r.collection}/${r.id}`, r.rev]))
  const takeBaseline = async () => {
    if (baseline) return
    const answer = await page.js('location.origin').then(origin => origin === site ? snapshot() : null).catch(() => null)
    if (Array.isArray(answer)) {
      baseline = revs(answer)
      runsSeen = baseline
    }
  }
  const changed = (seen, row) => seen.get(`${row.collection}/${row.id}`) !== row.rev
  const runStates = new Map()
  const runMoved = row => changed(runsSeen, row) && runStates.get(row.id) !== row.data?.state
  const passLogin = async address => {
    await fillNode(await onScreen('textbox', 'Email address', 15_000), address)
    await page.pointer(await onScreen('button', 'Continue with email'))
    const codeBox = await onScreen('textbox', 'Sign-in code', 15_000)
    await fillNode(codeBox, await codeFor(address))
    const landed = async () => (await unlessLeaving(() => page.js(APP_READY))) || (await page.find('textbox', 'Workspace name', 0)) || (await unlessLeaving(() => page.js(TEXT_LEFT)))
    await waitFor(async () => (await landed()) || (await page.find('button', 'Continue', 0)), 'the code to be taken', 20_000)
    if (!(await landed())) {
      const submit = await page.find('button', 'Continue', 0)
      if (submit) await page.pointer(submit).catch(() => {})
    }
    await waitFor(landed, 'the app or the workspace step', 20_000)
  }
  const keepLink = async (what, look) => {
    let answer = null
    await waitFor(async () => !(answer = await look()).waiting, `a new ${what}`, Math.max(timeout, 30_000))
    const { subject, links } = answer
    return { answer, take: at => {
      const wanted = at === 'site' ? home : address(at)
      const strays = links.filter(found => new URL(found).origin !== wanted)
      if (!links.length || strays.length) throw new Error(`"${subject}" ${links.length ? `links to ${[...new Set(strays.map(found => new URL(found).origin))].join(', ')}` : 'has no link to Legan'}, not to ${wanted}`)
      link = links[0]
      return { picked: `"${subject}" links to ${new URL(link).origin}${new URL(link).pathname}` }
    } }
  }
  const codeFor = async address => {
    if (live) {
      if (!askCode) throw new Error('{code} on the live site needs --new-email')
      return askCode(address)
    }
    const { code, seen: mails } = await ask('/mail/code', { to: address, after: seen.mail.get(address) ?? 0 })
    seen.mail.set(address, mails)
    return code
  }
  const TYPED = {
    '{email}': () => mine('{email}'),
    '{new-email}': () => {
      if (live && !newEmail) throw new Error('{new-email} on the live site needs --new-email <address>')
      Object.assign(account, { email: live ? newEmail : `owner-${randomBytes(4).toString('hex')}@verify-legan.test`, slug: null, session: null })
      return account.email
    },
    '{code}': () => codeFor(mine('{code}')),
    '{new-workspace}': () => `Harbour Desk ${randomBytes(3).toString('hex')}`,
    '{bot-token}': async () => {
      if (live) throw new Error('{bot-token} needs the local stack')
      return (await ask('/telegram/token', {})).token
    },
  }
  const signIn = async (email, list = null) => {
    const address = email || `owner-${randomBytes(4).toString('hex')}@verify-legan.test`
    if (list) await ask('/listed', { email: address, list })
    await page.clearSession(site)
    await page.go(`${site}/login`)
    await passLogin(address)
    await enter(address)
    return { email: address, slug: account.slug }
  }
  const enter = async address => {
    const named = await page.find('textbox', 'Workspace name', 0)
    if (named) {
      await fillNode(named, `Verify ${randomBytes(4).toString('hex')}`)
      await page.pointer(await onScreen('button', 'Create workspace'))
    }
    await waitFor(async () => (await unlessLeaving(() => page.js(APP_READY))) || (await unlessLeaving(() => page.js(TEXT_LEFT))), 'the app to draw', 20_000)
    await page.quiet()
    account.email = address
    account.slug = (await page.js(TEXT_LEFT)) ? null : (await page.js('location.pathname')).split('/')[1]
    account.session = await page.session(site)
    saveAccount(account)
  }

  let clockShift = 0
  let cut = false
  let reconnecting = 0
  const restore = async () => {
    if (!cut) return
    await page.network(true)
    cut = false
  }

  const run = async step => {
    picked = ''
    const out = await act(step)
    if (apps && !['signed-out', 'asks-for-sign-in', 'mail-later'].includes(step.verb)) for (const origin of Object.values(addresses)) {
      const token = await page.session(origin)
      if (token) sessions.set(origin, token)
    }
    if (['sign-in', 'sign-in-here', 'open', 'go', 'reload', 'clock', 'feature'].includes(step.verb)) page.log.opened = page.log.loads
    if (['sign-in', 'open', 'go', 'reload'].includes(step.verb)) {
      if (!live && !ranBefore) ranBefore = await ask('/agents-ran').catch(() => null)
      await takeBaseline()
    }
    return picked ? { ...(out ?? {}), picked } : out
  }

  const codeInDialog = async () => {
    let code = null
    await waitFor(async () => {
      const command = await page.js('[...(document.querySelector("[role=dialog]") ?? document.querySelector("main") ?? document.body).querySelectorAll("pre, code, input, textarea")].map(e => e.value || e.innerText || "").find(t => t.includes("LEGAN_CODE=")) || ""')
      code = /LEGAN_CODE=([A-Z0-9]+)/.exec(command)?.[1]
      return !!code
    }, 'the code').catch(() => { throw new Error('no LEGAN_CODE in the open dialog or on the page; open Add computer first') })
    return code
  }

  const heldAt = at => {
    if (!sessions.has(at)) throw new Error(`the drive never saw the browser signed in at ${at}, so this proves nothing`)
    return sessions.get(at)
  }
  const refusedAt = async (at, held) => {
    const { status } = await client(at, held).json('GET', '/auth/session')
    if (status !== 401) throw new Error(`the server still answers ${status} to the session the browser held at ${at}`)
  }

  const act = async step => {
    if (live && step.verb === 'sign-in' && !step.email) return { picked: 'live: the cookie file is the signed-in account' }
    if (live && LOCAL_ONLY.includes(step.verb)) throw new Error(`${step.verb} needs the local stack; the live site keeps its secrets on the server`)
    switch (step.verb) {
      case 'sign-in': return signIn(step.email, step.list)
      case 'open': await page.go(step.path === '{link}' ? linked() : `${site}${step.path}`); return
      case 'tab': return page.tab(step.name, { another: step.another })
      case 'close-tab': await page.closeTab(step.name); return
      case 'session-expires': await page.clearSession(site); return
      case 'kept-page':
        address('site')
        if (step.held) await page.forgetCopies()
        return ask('/kept', { held: step.held })
      case 'still-open': {
        const again = page.log.loads - (page.log.opened ?? 0)
        if (again > 0) throw new Error(`the page in this tab loaded ${again} more time${again === 1 ? '' : 's'} since the drive opened it; it is at ${await page.js('location.origin + location.pathname')}`)
        return
      }
      case 'address': site = address(step.at); return
      case 'move': address('site'); return ask('/move', step.app ? { app: step.app, state: step.state } : step.next ? { next: step.next } : { to: step.to })
      case 'sign-in-here': {
        const who = step.email ?? mine('sign-in-here')
        const before = await page.js('location.origin')
        await passLogin(who)
        if (Object.values(addresses).includes(before)) site = before
        await enter(who)
        return
      }
      case 'signed-in': {
        mine('signed-in')
        await waitFor(() => unlessLeaving(() => page.js(APP_READY)), 'the app to draw', 20_000)
        await page.quiet()
        account.slug = (await page.js('location.pathname')).split('/')[1]
        account.session = (await page.session(home)) ?? (await page.session(site))
        if (!account.session) throw new Error('the app is open and the browser holds no session')
        saveAccount(account)
        await takeBaseline()
        return { picked: `workspace ${account.slug}` }
      }
      case 'may-build': return ask('/may-build', { email: mine('may-build') })
      case 'mail-later': return ask('/mail/later', { to: step.email ?? mine('mail-later') })
      case 'signed-out': {
        const at = address(step.at)
        const held = heldAt(at)
        await waitFor(async () => !(await page.session(at)), `the browser to hold no session for ${at}`)
        if (!(await page.signedOutAt(at))) throw new Error(`the browser holds no time of the logout for ${at}`)
        return refusedAt(at, held)
      }
      case 'asks-for-sign-in': {
        const at = address(step.at)
        const held = heldAt(at)
        let status = ''
        await page.peek(at, SESSION_STATUS, read => waitFor(async () => (status = await read().catch(() => '')) === 401, `the server to answer 401 when the browser asks at ${at}`)).catch(error => {
          throw new Error(`${error.message}; the last answer was ${status || 'none'}`)
        })
        return refusedAt(at, held)
      }
      case 'asks-first': {
        const note = `legan.askFirst.${new URL(address(step.at)).host}`
        return waitFor(() => page.js(`localStorage.getItem(${JSON.stringify(note)}) !== null`), `the app to note that its next start asks ${step.at} first`)
      }
      case 'snapshot-unchanged': {
        const { snapshots } = page.log
        await waitFor(() => snapshots.length, 'the workspace snapshot response')
        if (snapshots.length !== 1 || snapshots[0] !== 304) throw new Error(`expected one snapshot response with status 304, got ${snapshots.join(', ')}`)
        return { picked: 'workspace snapshot 304' }
      }
      case 'copy-number': {
        if (step.action === 'same' && copyNumber === null) throw new Error('run copy-number keep first')
        let stored
        await page.peek(site, WORKSPACE_COPY, read => waitFor(async () => (stored = await read().catch(() => '')) !== '', 'the browser to read its stored copy'))
        const rows = JSON.parse(stored).flatMap((name, i, all) => name === 'legan-sync' && all[i + 1] === 'snapshots' ? all[i + 2] : [])
        const copies = rows.filter(row => Array.isArray(row.records))
        const seq = copies[0]?.seq
        if (copies.length !== 1 || !Number.isSafeInteger(seq) || seq <= 0) throw new Error('expected one stored workspace copy with a positive number')
        if (step.action === 'keep') copyNumber = seq
        if (seq !== copyNumber) throw new Error(`the stored workspace number changed from ${copyNumber} to ${seq}`)
        return { seq }
      }
      case 'unsent':
      case 'workspace-copy': {
        const at = step.at === 'site' ? home : address(step.at)
        let stored = ''
        const [what, read] = step.verb === 'unsent' ? ['unsent text', UNSENT_TEXT] : ['copy of the workspace', WORKSPACE_COPY]
        await page.peek(at, read, read => waitFor(async () => (stored = await read().catch(() => '')) !== '' && stored.includes(step.words) !== step.absent, `the ${what} stored for ${at} to ${step.absent ? 'lose' : 'hold'} "${step.words}"`)).catch(error => {
          throw new Error(`${error.message}; it holds ${stored.length} characters${stored ? `: ${stored.slice(0, 200)}` : ''}`)
        })
        return
      }
      case 'copy-link': link = await page.js('location.href'); return { picked: new URL(link).pathname }
      case 'mail-link': {
        const to = mine('mail-link')
        const { answer, take } = await keepLink(`mail to the signed-in address with "${step.words}" in its subject`, () => ask('/mail/link', { to, words: step.words, after: seen.mail.get(to) ?? 0 }))
        seen.mail.set(to, answer.seen)
        return take(step.at)
      }
      case 'telegram-link': {
        const { answer, take } = await keepLink(`bot message with a link holding "${step.words}"`, () => ask('/telegram/link', { words: step.words, after: seen.telegram }))
        seen.telegram = answer.seen
        return take(step.at)
      }
      case 'same-computer': {
        if (!computer) throw new Error('no computer connected in this drive; run connect-computer first')
        const now = await ask('/runner')
        for (const [what, was, is] of [['process', computer.pids, now.pids], ['saved server address', computer.server, now.server], ['identity', computer.machineId, now.machineId]]) {
          if (String(was) !== String(is)) throw new Error(`the computer's ${what} changed from ${was} to ${is || 'none'}`)
        }
        return { picked: `process ${now.pids}, server ${now.server}` }
      }
      case 'delete-chat': {
        const id = new URL(await page.js('location.href')).pathname.split('/work/')[1]
        if (!id) throw new Error('delete-chat needs the page of a chat')
        await write({ op: 'delete', collection: 'agentSessions', id })
        return { picked: id }
      }
      case 'agent-finish': return ask('/agent/finish', {})
      case 'agent-reads': return ask('/agent/reads', {})
      case 'go': await page.go(`${site}/${slug()}${step.route === '/' ? '' : step.route}`); return
      case 'reload': await page.cdp.send('Page.reload'); await page.quiet(15_000); return
      case 'width': await page.resize(step.px); await page.quiet(); return { width: step.px }
      case 'offline': {
        cut = true
        await page.network(false)
        const online = await page.js('navigator.onLine')
        return { online, picked: `navigator.onLine is ${online}` }
      }
      case 'online': await page.network(true); cut = false; reconnecting = RETRY_WITHIN; return
      case 'slow': cut = true; await page.network(true, step.ms); return
      case 'server-down': return ask('/server/stop', {})
      case 'server-up': return ask('/server/start', { grokBuild: step.grokBuild })
      case 'feature': {
        const settings = (await snapshot()).find(row => row.collection === 'storeValues' && row.id === 'settings')
        const value = settings?.data?.value ?? {}
        await write({ collection: 'storeValues', id: 'settings', op: 'put', data: { value: { ...value, features: { ...value.features, [step.name]: { ...value.features?.[step.name], enabled: step.on } } } } })
        await page.cdp.send('Page.reload')
        await page.quiet(15_000)
        return
      }
      case 'edit-elsewhere': {
        const found = (await snapshot()).filter(row => row.collection === step.collection && JSON.stringify(row.data).includes(step.words))
        if (found.length !== 1) throw new Error(`${found.length} live ${step.collection} hold "${step.words}"; edit-elsewhere needs exactly one`)
        await write({ collection: step.collection, id: found[0].id, op: 'patch', data: { [step.field]: step.text } })
        return { id: found[0].id }
      }
      case 'click': await page.pointer(await onScreen(step.role, step.name, timeout, step.scope)); await page.quiet(); return
      case 'find': await onScreen(step.role, step.name, timeout, step.scope); return
      case 'find-later': await onScreen(step.role, step.name, Math.max(timeout, 60_000)); return
      case 'find-no': await absent(step.role, step.name, step.scope); return
      case 'fill': {
        const slot = Object.hasOwn(TYPED, step.text) ? TYPED[step.text] : null
        const field = await onScreen(step.role, step.name, timeout, step.scope)
        await fillNode(field, slot ? await slot() : step.text)
        if (step.text === '{code}') await waitFor(async () => !(await page.find(step.role, step.name, 0)), 'the page to take the code', codeWait).catch(async error => {
          const left = await page.find(step.role, step.name, 0)
          if (left) await fillNode(left, '')
          throw error
        })
        return
      }
      case 'type': await page.cdp.send('Input.insertText', { text: step.text }); return
      case 'press': await page.press(step.keys); await page.quiet(); return
      case 'unless-seen': {
        const { inner } = step
        let seen = false
        const asked = async () => (await resolveAll(inner.role, inner.name, inner.scope)).ids.length > 0
        await waitFor(async () => (seen = (await page.text()).includes(step.text)) || asked(), `"${step.text}" on the page or ${inner.role} "${inner.name}"`)
        if (seen) return { picked: `not needed: the page holds "${step.text}"` }
        return act(inner)
      }
      case 'twice': {
        const { inner } = step
        const id = inner.verb === 'click' && await onScreen(inner.role, inner.name, timeout, inner.scope)
        const act = () => id ? page.pointer(id) : page.press(inner.keys)
        await act()
        await act().catch(error => { if (inner.verb === 'press') throw error })
        await page.quiet()
        return
      }
      case 'upload': await page.setFiles(step.files.map(f => resolve(f)), step.label ? `input[type=file][aria-label=${JSON.stringify(step.label)}]` : undefined); await page.quiet(); return
      case 'see': await waitFor(async () => (await page.text()).includes(step.text), `"${step.text}" on the page`); return
      case 'see-within': await waitFor(async () => (await page.text()).includes(step.text), `"${step.text}" on the page within ${step.seconds} seconds`, step.seconds * 1000); return
      case 'see-later': {
        const shows = async () => (await page.text()).includes(step.text)
        for (let looks = 1; looks < 7; looks++) {
          if (await waitFor(shows, step.text, 10_000).then(() => true, () => false)) return { picked: `after ${looks - 1} reloads` }
          await page.cdp.send('Page.reload')
          await page.quiet(15_000)
        }
        await waitFor(shows, `"${step.text}" on the page, with a reload every ten seconds`, 10_000)
        return
      }
      case 'see-once': {
        let times = 0
        await waitFor(async () => (times = (await page.text()).split(step.text).length - 1) === 1, `"${step.text}" once on the page`).catch(error => { throw new Error(`${error.message}; it is there ${times} times`) })
        return
      }
      case 'see-after': {
        let after = null
        await waitFor(async () => {
          const text = await page.text()
          const at = text.lastIndexOf(step.earlier)
          after = at < 0 ? null : text.slice(at + step.earlier.length)
          return after?.toLowerCase().includes(step.text.toLowerCase())
        }, `"${step.text}" after "${step.earlier}"`).catch(error => { throw new Error(`${error.message}; ${after === null ? 'the earlier text is not there' : `after it stands "${after.trim().slice(0, 300)}"`}`) })
        return { picked: after.trim().replace(/\s+/g, ' ').slice(0, 300) }
      }
      case 'see-no': await waitFor(async () => !(await page.text()).includes(step.text), `"${step.text}" to leave the page`); return
      case 'value': {
        let now = null
        try {
          await waitFor(async () => {
            now = await page.onNode(await onScreen(step.role, step.name, timeout, step.scope), 'function () { return "value" in this ? String(this.value) : this.innerText }')
            return (now === step.text) !== step.absent
          }, `${step.role} "${step.name}" to ${step.absent ? 'stop holding' : 'hold'} "${step.text}"`)
        } catch (error) {
          throw new Error(now === null ? error.message : `${error.message}; it holds "${now.slice(0, 120)}"`, { cause: error })
        }
        return
      }
      case 'url': {
        const text = slotted(step.text)
        let at = ''
        await waitFor(async () => (at = await page.js('location.href').catch(() => at)).includes(text), `the address to hold ${text}`).catch(error => { throw new Error(`${error.message}; it is ${at.split('#')[0]}`) })
        return
      }
      case 'server': {
        if (step.fresh && !baseline) throw new Error('server new needs a page of the site opened earlier in this drive, to know which records were there before')
        let rows = []
        const words = step.words.includes('{today}') ? step.words.replaceAll('{today}', await page.js(BROWSER_TODAY)) : step.words
        const read = await snapshotReader()
        const holds = row => JSON.stringify(row.data ?? {}).toLowerCase().includes(words.toLowerCase())
        try {
          await waitFor(async () => {
            const answer = await read()
            if (!Array.isArray(answer)) throw new Error(`the server copy answered ${answer.status}; is the page signed in?`)
            rows = answer.filter(r => r.collection === step.collection && (!step.fresh || changed(baseline, r)))
            return step.absent ? !rows.some(holds) : step.once ? rows.filter(holds).length === 1 : rows.some(holds)
          }, `the server's ${step.fresh ? 'new ' : ''}${step.collection} to ${step.absent ? 'lose' : step.once ? 'hold exactly once' : 'hold'} "${words}"`, Math.max(timeout, reconnecting), live ? 2000 : 150)
        } catch (error) {
          const names = rows.map(r => String(r.data?.title ?? r.data?.name ?? r.data?.state ?? '').slice(0, 60)).filter(Boolean)
          throw new Error(`${error.message}; ${rows.length} live ${step.fresh ? 'new ' : ''}${step.collection}${names.length ? `: ${names.slice(0, 8).join(' | ')}` : ''}`, { cause: error })
        }
        const hits = rows.filter(holds)
        const of = `${rows.length}${step.fresh ? ' new' : ''} ${step.collection}`
        return { records: rows.length, matched: hits.length, id: hits[0]?.id ?? null, picked: hits.length ? `${hits.length} of ${of} hold it; one is ${hits[0].id}` : `none of ${of} hold it` }
      }
      case 'server-refuses': {
        const workspace = places.get(new URL(linked()).pathname.split('/')[1])
        if (!workspace) throw new Error('the server gave this drive no id for the workspace of {link}; put a server step on one of its pages first, while the person belongs to it and to another')
        let answered = null
        await waitFor(async () => {
          const answer = await serverSnapshot(site, await page.session(site), { workspace })
          answered = Array.isArray(answer) ? 200 : answer.status
          return answered === 404
        }, 'the server to refuse that workspace').catch(error => { throw new Error(`${error.message}; it answered ${answered}`, { cause: error }) })
        return { picked: 'the server answered 404' }
      }
      case 'invitations-open': return ask('/invitations')
      case 'silence-over': return ask('/silence-over', {})
      case 'subagents-on': return ask('/subagents')
      case 'grok-on': return ask('/grok', {})
      case 'messages-now-on': return ask('/messages-now')
      case 'office-closed': return ask('/office-closed')
      case 'shared-on': return ask('/shared', {})
      case 'every-pair-talks': {
        const pairs = await askEveryPair(client(site, await page.session(site), { 'x-legan-agents': everyAgent().join(',') }))
        return { picked: `${pairs.length} pairs: ${pairs.join(', ')}` }
      }
      case 'woken': {
        let times = null
        await waitFor(async () => (times = await ask('/team-times')).isDone, 'the next turn of the chat with sub-agents', Math.max(timeout, 120_000)).catch(error => { throw new Error(`${error.message}; ${times ? `${times.starts.length} sub-agents started` : 'nothing started'}`, { cause: error }) })
        return { ...times, picked: `sub-agents started ${times.starts.join(', ')} ms after the call; the next turn started ${times.wakes} ms after the last one ended` }
      }
      case 'wait-run': {
        if (!runsSeen) throw new Error('wait run settled needs a page of the site opened earlier in this drive, to know which runs were there before')
        const since = runsSeen === baseline ? 'since the drive began' : 'since the last wait run settled'
        const end = Date.now() + (slowRun ? Math.max(timeout, 60_000) : timeout)
        let run = null
        let answer = null
        const read = await snapshotReader()
        await waitFor(async () => {
          answer = await read()
          if (!Array.isArray(answer)) return false
          run = answer.filter(r => r.collection === 'agentRuns' && runMoved(r)).sort((a, b) => String(a.data?.createdAt ?? '').localeCompare(String(b.data?.createdAt ?? ''))).at(-1) ?? null
          if (!run && Date.now() > end) throw new Error(`no new run was started ${since}; ${answer.filter(r => r.collection === 'agentRuns').length} older runs left alone`)
          return SETTLED_RUN.includes(run?.data?.state)
        }, `run ${run?.id ?? '(none yet)'} to settle (last state ${run?.data?.state ?? 'none'})`, Math.max(timeout, slowRun ? 900_000 : 300_000), slowRun ? 3000 : 150)
        runsSeen = revs(answer)
        for (const row of answer) if (row.collection === 'agentRuns') runStates.set(row.id, row.data?.state)
        if (step.state && run.data.state !== step.state) throw new Error(`run ${run.id} settled ${run.data.state}, not ${step.state}${run.data.error || run.data.question ? `: ${String(run.data.error || run.data.question).slice(0, 400)}` : ''}`)
        return { state: run.data.state, run: run.id, picked: `run ${run.id} ${run.data.state}` }
      }
      case 'account-ready': {
        const { json } = client(site, await page.session(site))
        const missing = await notReady(path => json('GET', path))
        if (missing.length) throw new Error(`this account is not ready for the walk: ${missing.join('; ')}`)
        return { picked: 'the Factory, builds, Bot and hubs are on for it' }
      }
      case 'drawn': {
        const DRAWN = `(() => { const main = document.querySelector('main, [role=main]'); if (!main) return { main: false, root: (document.getElementById('root')?.childElementCount ?? 0) > 0 }; const r = main.getBoundingClientRect(); const missing = [...main.querySelectorAll('h1, h2, h3, [role=heading]')].map(h => h.innerText.trim()).find(t => /\\bnot found$/i.test(t)) ?? null; return { main: true, text: main.innerText.trim().length, parts: main.querySelectorAll('img, svg, input, textarea, canvas, [role=img]').length, area: r.width * r.height, missing, at: location.pathname } })()`
        let seen = null
        try {
          await waitFor(async () => {
            seen = await page.js(DRAWN)
            return seen.main && seen.area > 0 && (seen.text > 0 || seen.parts > 0)
          }, 'the main region to show content')
        } catch {
          throw new Error(seen?.main ? 'the main region is blank' : `no main region on the page${seen?.root ? '' : ' and #root is empty: the app did not draw'}${page.log.page.length ? `; page errors: ${[...new Set(page.log.page)].join(' / ')}` : ''}`)
        }
        await page.quiet()
        if (page.log.page.length) throw new Error(`the page logged errors: ${[...new Set(page.log.page)].join(' / ')}`)
        seen = await page.js(DRAWN)
        if (seen.missing) throw new Error(`${seen.at} drew the app's "${seen.missing}" page; the route is wrong or the page is gone`)
        return { text: seen.text }
      }
      case 'mark':
      case 'point':
        if (annotations.length >= 4) throw new Error('at most 4 annotations per shot; take a shot before adding more')
        annotations.push({ kind: step.verb, id: await onScreen(step.role, step.name, timeout, step.scope), target: { role: step.role, name: step.name }, note: step.note })
        return
      case 'arrow':
        if (annotations.length >= 4) throw new Error('at most 4 annotations per shot; take a shot before adding more')
        annotations.push({ kind: 'arrow', id: await onScreen(step.role, step.name, timeout, step.scope), toId: await onScreen(step.to.role, step.to.name, timeout, step.scope), target: { role: step.role, name: step.name }, to: step.to, note: step.note })
        return
      case 'shot': return capture(step.name, step.targets)
      case 'look': return look.record(step, await onScreen(step.role, step.name, timeout))
      case 'film': return film.record({ step, base: nextBase(step.name), act, locate: (role, name) => onScreen(role, name) })
      case 'moved': return film.moved(step, await onScreen(step.role, step.name, timeout, step.scope))
      case 'still': return film.still(step, await onScreen(step.role, step.name, timeout, step.scope))
      case 'steady': return film.steady(step, await onScreen(step.role, step.name, timeout, step.scope))
      case 'downloads':
        downloadDir = downloads ?? join(tmpdir(), 'legan-verify-downloads', randomBytes(4).toString('hex'))
        await page.allowDownloads(downloadDir)
        downloadedBefore = downloadsIn(downloadDir)
        return { into: downloadDir }
      case 'see-download': {
        if (!downloadDir) throw new Error('run the downloads step first')
        let found
        await waitFor(() => (found = freshDownload(downloadDir, step.ext, downloadedBefore)), `a new .${step.ext} download`, Math.max(timeout, downloadWait))
        downloadedBefore = downloadsIn(downloadDir)
        return { file: join(downloadDir, found) }
      }
      case 'connect-grok-computer': return ask('/runner/grok', { code: await codeInDialog() })
      case 'connect-computer': {
        const code = await codeInDialog()
        if (!live) {
          const paired = await ask('/runner', { code, name: step.name })
          computer = await ask('/runner')
          return paired
        }
        if (liveRunner) await runnerLose(liveRunner.id)
        const up = await runnerUp({ target: { site, token: account.session, run: null, live: true }, code, computerName: step.name, standIn: agent === 'real' ? 'real' : null, model: agent === 'real' ? model : null, alongside: true, cookieFile })
        liveRunner = up
        note(`connect-computer paired throwaway runner ${up.id} as ${up.name}${up.model ? `, real Claude Code capped at --model ${up.model}` : ', stand-in agent'}; remove it with node ci/verify.mjs runner down ${up.id} --cookie-file <path>`)
        return { runner: up.id, picked: `throwaway runner ${up.id}, agents: ${up.agents.join(', ') || 'none'}` }
      }
      case 'connect-second-computer': return ask('/second', { action: 'connect', name: step.name, code: await codeInDialog() })
      case 'second-computer': return ask('/second', { action: step.action })
      case 'hub-asked': await waitFor(async () => { const { asked, saved } = await ask('/hub'); return asked >= step.n && saved >= step.n }, `the provider behind the hub to answer ${step.n} requests, and the hub to save their count`); return
      case 'hub-key-hidden': {
        const { key, withKey, logs, error } = await ask('/hub-key')
        if (error) throw new Error(error)
        if (!withKey) throw new Error('the stand-in provider was not asked with its key yet, so nothing shows that the key is in use')
        if (logs.length) throw new Error(`the provider's key is in ${logs.join(', ')}`)
        if ((await page.text()).includes(key)) throw new Error("the provider's key is on the page")
        return { picked: `${withKey} requests had the key; no log and not this page` }
      }
      case 'agents-working': {
        let now = null
        await waitFor(async () => (now = await ask('/agents-working')).here === step.here && now.there === step.there, 'the agents', Math.max(timeout, 30_000)).catch(() => { throw new Error(`${now.here} agents work here and ${now.there} there, not ${step.here} and ${step.there}`) })
        return
      }
      case 'jobs-started':
      case 'agents-ran': {
        const jobs = step.verb === 'jobs-started'
        const none = { here: 0, there: 0 }
        ranBefore ??= { ...none, jobs: none }
        const before = jobs ? ranBefore.jobs : ranBefore
        let ran = null
        await waitFor(async () => {
          const answer = await ask('/agents-ran')
          const now = jobs ? answer.jobs : answer
          ran = { here: now.here - before.here, there: now.there - before.there }
          return ran.here === step.here && ran.there === step.there
        }, 'the agents').catch(() => { throw new Error(`since this drive began the agent ran ${ran.here} times here and ${ran.there} times there, not ${step.here} and ${step.there}`) })
        return
      }
      case 'pull-requests': {
        let found = []
        const right = () => found.length === step.n && (!step.words || found.some(pull => `${pull.title}\n${pull.body}`.includes(step.words)))
        try {
          await waitFor(async () => (found = await ask('/pull-requests')) && right(), 'the pull requests')
        } catch {
          throw new Error(`GitHub holds ${found.length} pull requests${found.length ? `: ${found.map(pull => `${pull.title} (${pull.headRefName})`).join(' | ')}` : ''}, not ${step.n}${step.words ? ` with "${step.words}"` : ''}`)
        }
        const live = found.flatMap(pull => (pull.acts ?? []).map(act => `${act} in #${pull.number}`))
        if (live.length) throw new Error(`text from Legan would notify someone or point at an issue on GitHub: ${live.join(', ')}`)
        return { picked: found.map(pull => `#${pull.number} ${pull.title}`).join(', ') || 'none' }
      }
      case 'stop-computer': {
        if (!live) return ask('/runner/stop', {})
        await pairedRunner()
        return runnerLose(liveRunner.id)
      }
      case 'start-computer': {
        if (!live) return ask('/runner/start', {})
        await pairedRunner()
        return runnerBack(liveRunner.id)
      }
      case 'agent-started': {
        if (live && !liveRunner) throw new Error('agent-started on a live site reads the log of the runner that connect-computer paired in this drive; run connect-computer first')
        const from = live ? [dirname(runnerRoot(null)), began, liveRunner.id] : [scratch, began]
        let calls = []
        try {
          await waitFor(async () => (calls = agentCallsSince(...from)).length > 0, 'an agent started since the drive began')
        } catch {
          throw new Error(`no agent started since the drive began${scratch ? '' : '; this drive has no local run to read'}`)
        }
        const call = calls.at(-1)
        const files = call.filesAtStart.map(f => f.path)
        const problems = [
          ...(call.model === step.model ? [] : [`it got --model ${call.model ?? '(none)'}, not ${step.model}`]),
          ...(!step.file || files.some(f => f === step.file || f.endsWith(`/${step.file}`)) ? [] : [`its folder held ${files.length ? files.slice(0, 8).join(', ') : 'no files'}, not ${step.file}`]),
        ]
        if (problems.length) throw new Error(`the newest of ${calls.length} agent starts since the drive began: ${problems.join('; ')}`)
        return { picked: `newest of ${calls.length} agent starts: --model ${call.model}${step.file ? `, ${files.length} files at start` : ''}` }
      }
      case 'stand-in': return { picked: (await ask('/stand-in', { tool: step.tool, mode: step.mode, second: step.second })).what }
      case 'repository': return ask('/repository', { action: step.action, second: step.second })
      case 'remote': return ask('/remote', { action: step.action, branch: step.branch })
      case 'telegram-start': {
        const id = await onScreen('link', step.name)
        const href = await page.onNode(id, 'function () { return this.href }')
        const start = new URL(href).searchParams.get('start')
        if (!start) throw new Error(`the link "${step.name}" has no start code`)
        const answer = await ask('/telegram/say', { text: `/start ${start}` })
        return { status: answer.status }
      }
      case 'telegram': { const answer = await ask('/telegram/say', { text: step.text }); return { status: answer.status, result: answer.body?.status ?? null } }
      case 'agree': {
        if (!runsSeen) throw new Error('agree needs a page of the site opened earlier in this drive, to know which runs were there before')
        const onPage = step.where === 'on page'
        const asked = onPage
          ? async () => { said = await page.js("document.querySelector('main')?.innerText.slice(-400) ?? ''"); return page.js("[...document.querySelectorAll('main button')].some(button => button.innerText.trim() === 'Do it' && !button.disabled)") }
          : async () => { said = (await ask('/telegram')).sent.at(-1)?.text ?? ''; return said.includes('Answer yes or no.') }
        let said = ''
        let started = false
        await waitFor(async () => {
          const rows = await snapshot()
          started = Array.isArray(rows) && rows.some(r => r.collection === 'agentRuns' && runMoved(r))
          return started || asked()
        }, 'the request to start work or to be asked for a yes or no', Math.max(timeout, 90_000), slowRun ? 3000 : 500).catch(error => {
          throw new Error(`${error.message}; the last words are "${said.slice(0, 400) || 'nothing yet'}"`)
        })
        if (started) return { picked: 'the work started without a question' }
        if (onPage) {
          await page.pointer(await onScreen('button', 'Do it', timeout))
          await page.quiet()
        } else await ask('/telegram/say', { text: 'yes' })
        return { picked: 'Legan asked first and got a yes' }
      }
      case 'telegram-reply': {
        let answer = null
        await waitFor(async () => !(answer = await ask('/telegram/say', { text: step.text, replyTo: step.words })).waiting, `a bot message holding "${step.words}"`, Math.max(timeout, 30_000))
        return { status: answer.status, result: answer.body?.status ?? null }
      }
      case 'email-forward': {
        if (!account.email) throw new Error('sign in first; the forward comes from the signed-in address')
        const answer = await ask('/email', { from: account.email, ...readForward(resolve(step.file)) })
        return { status: answer.status, result: answer.body?.status ?? null }
      }
      case 'email-automatic': {
        if (!account.email) throw new Error('sign in first; the mail comes from the signed-in address')
        const { status, body } = await ask('/email', { from: account.email, ...readForward(resolve(step.file)), automatic: true })
        if (body?.status !== 'ignored' || body.reason !== 'automatic') throw new Error(`the server answered ${status} ${JSON.stringify(body)} to an automatic mail, not that it ignores it`)
        return { status, result: body.status }
      }
      case 'email': {
        if (!account.email) throw new Error('sign in first; the task email comes from the signed-in address')
        const answer = await ask('/email', { from: account.email, subject: step.subject, text: step.text })
        return { status: answer.status, result: answer.body?.status ?? null }
      }
      case 'email-reply': {
        if (!account.email) throw new Error('sign in first; the reply comes from the signed-in address')
        let answer = null
        await waitFor(async () => !(answer = await ask('/email/reply', { from: account.email, text: step.text })).waiting, `a task email from Legan to ${account.email}`, Math.max(timeout, 30_000))
        return { status: answer.status, result: answer.body?.status ?? null, picked: `replied to "${answer.subject}"` }
      }
      case 'mail-sent': {
        if (!account.email) throw new Error('sign in first; mail-sent reads mail to the signed-in address')
        let hit = null
        await waitFor(async () => (hit = (await ask('/mail')).filter(m => JSON.stringify(m.to ?? '').includes(account.email)).find(m => `${m.subject} ${(m.files ?? []).join(' ')}`.includes(step.words))), `a mail to the signed-in address holding "${step.words}"`, Math.max(timeout, 30_000))
        return { picked: `"${hit.subject}"${hit.files?.length ? ` with ${hit.files.join(', ')}` : ''}` }
      }
      case 'telegram-sent': {
        if (step.times !== undefined) {
          const { sent } = await ask('/telegram')
          const hits = sent.filter(m => m.text.includes(step.words))
          if (hits.length !== step.times) throw new Error(`the bot sent ${hits.length} messages holding "${step.words}", not ${step.times}${hits.length ? `; the last one says "${hits.at(-1).text.slice(0, 400)}"` : ''}`)
          return { picked: `${hits.length} of ${sent.length} messages hold it` }
        }
        let hit = null
        let last = null
        await waitFor(async () => {
          const { sent } = await ask('/telegram')
          last = sent.at(-1)
          return (hit = sent.find(m => m.text.includes(step.words)))
        }, `a bot message holding "${step.words}"`, Math.max(timeout, 60_000)).catch(error => {
          throw new Error(`${error.message}; the last one says "${last?.text.slice(0, 400) ?? 'nothing yet'}"`)
        })
        return { picked: `${hit.method} ${hit.text.slice(0, 60)}` }
      }
      case 'outside-agent': {
        const { outsideScenario } = await import('../factory/scenarios.mjs')
        return outsideScenario(step.scenario, readState(basename(scratch)), page, account, shot)
      }
      case 'note': note(step.line); return
      case 'clock': {
        clockShift += step.ms
        await page.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: shiftedClock(clockShift) })
        await page.cdp.send('Page.reload')
        await page.quiet(15_000)
        return
      }
      default: throw new Error(`no driver for step ${step.verb}`)
    }
  }

  return { run, shot, nearby, signIn, restore }
}
