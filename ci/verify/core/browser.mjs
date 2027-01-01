import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHROME_ARGS, chromeStopper, findChrome } from '../../../app/scripts/chrome.mjs'
import { countRequests } from '../../ops/release/budget.mjs'
import { heavySlot } from '../../../app/scripts/heavy-slot.mjs'
import { addressesOf, nameOf, readList } from '../../products.mjs'
import { createRequestCount } from './public-requests.mjs'
import { createRunning } from './running.mjs'
import { cookiesOf, FAMILY_COOKIE, SESSION_COOKIE } from './session.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const APP_NAMES = new Set(readList(join(import.meta.dirname, '../../..')).products.flatMap(addressesOf).map(nameOf))
const familyDomain = origin => {
  const { hostname } = new URL(origin)
  return APP_NAMES.has(nameOf(origin)) ? hostname.slice(hostname.indexOf('.') + 1) : hostname
}
const SIGNED_OUT_COOKIE = '__Host-legan_signed_out'

const KEYS = {
  Enter: { code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { code: 'Escape', keyCode: 27 },
  Tab: { code: 'Tab', keyCode: 9 },
  Backspace: { code: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', keyCode: 46 },
  Space: { code: 'Space', keyCode: 32, text: ' ', key: ' ' },
  ArrowUp: { code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', keyCode: 39 },
  Home: { code: 'Home', keyCode: 36 },
  End: { code: 'End', keyCode: 35 },
  ContextMenu: { code: 'ContextMenu', keyCode: 93 },
}
const MODIFIERS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8, Mod: process.platform === 'darwin' ? 4 : 2 }

function startChrome({ width, height }) {
  const profile = mkdtempSync(join(tmpdir(), 'verify-legan-chrome-'))
  const child = spawn(findChrome(), [
    ...CHROME_ARGS, '--headless=new', `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--hide-scrollbars', '--force-prefers-reduced-motion', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  const stop = chromeStopper(child, profile)
  const endpoint = new Promise((resolve, reject) => {
    let seen = ''
    child.stderr.on('data', chunk => {
      seen += chunk
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(seen)
      if (found) resolve(found[1])
    })
    child.once('exit', code => reject(new Error(`Chrome exited with ${code} before it opened its debugging port`)))
  })
  return { endpoint, stop }
}

function connect(url) {
  const socket = new WebSocket(url)
  const pending = new Map()
  const listeners = new Map()
  let id = 0
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(`${message.error.message} ${message.error.data ?? ''}`.trim()))
      else resolve(message.result)
      return
    }
    for (const listener of listeners.get(message.method) ?? []) listener(message.params)
  })
  const opened = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => reject(new Error(`could not open ${url}`)), { once: true })
  })
  return {
    opened,
    send: (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    }),
    on: (method, listener) => listeners.set(method, [...(listeners.get(method) ?? []), listener]),
    close: () => socket.close(),
  }
}

const shortPath = url => {
  const { pathname } = new URL(url)
  return pathname.replace(/[A-Za-z0-9_-]{20,}/g, '…')
}

export const holdsName = (name, wanted) => String(name ?? '').toLowerCase().includes(wanted.toLowerCase())

export async function openBrowser({ width = 1440, height = 900, scale = 2, slot = { label: 'node ci/verify.mjs drive' } } = {}) {
  await heavySlot(slot.label, { alongside: true, reason: slot.reason })
  const chrome = startChrome({ width, height })
  const browserUrl = await chrome.endpoint
  const port = new URL(browserUrl).port
  let first
  for (let tries = 0; tries < 50 && !first; tries++) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])
    first = list.find(t => t.type === 'page')
    if (!first) await sleep(100)
  }
  if (!first) throw new Error('Chrome opened no page')
  const viewport = { width, height, deviceScaleFactor: scale, mobile: false }
  const downloads = []
  const requestCount = createRequestCount()
  const openTab = async target => {
    const cdp = connect(target.webSocketDebuggerUrl)
    await cdp.opened
    const log = { calls: [], snapshots: [], errors: [], failed: [], page: [], loads: 0 }
    let documentFrame
    const requests = new Map()
    const running = createRunning()
    log.trace = []
    for (const what of ['requestWillBeSent', 'responseReceived', 'loadingFinished', 'loadingFailed']) cdp.on(`Network.${what}`, event => log.trace.push({ at: Date.now(), what, id: event.requestId, call: event.request && `${event.request.method} ${event.request.url.replace(/^https?:\/\/[^/]+/, '').slice(0, 70)}`, type: event.type }))
    requestCount.watchTab(cdp, target.id)
    cdp.on('Network.requestWillBeSent', ({ requestId, loaderId, request, type }) => {
      if (/^https?:/.test(request.url)) countRequests(request.url)
      if (type !== 'EventSource' && !/[?&]wait=1(?:&|$)/.test(request.url)) running.sent(requestId, loaderId, Date.now())
      if (/\/api\//.test(request.url) && request.method !== 'GET') requests.set(requestId, `${request.method} ${shortPath(request.url)}`)
    })
    cdp.on('Network.responseReceived', ({ requestId, loaderId, response }) => {
      if (documentFrame && loaderId === documentFrame.loaderId && response.url === documentFrame.snapshot) log.snapshots.push(response.status)
      if (requests.has(requestId)) log.calls.push(`${requests.get(requestId)} ${response.status}`)
      if (response.status >= 400) log.failed.push(`${response.status} ${shortPath(response.url)}`)
    })
    const settle = ({ requestId }) => {
      running.ended(requestId)
      requests.delete(requestId)
    }
    cdp.on('Network.loadingFinished', settle)
    cdp.on('Network.loadingFailed', settle)
    cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      const line = (exceptionDetails.exception?.description ?? exceptionDetails.text).split('\n')[0].slice(0, 200)
      log.errors.push(line)
      log.page.push(line)
    })
    cdp.on('Page.frameNavigated', ({ frame }) => {
      if (frame.parentId) return
      running.opened(frame.loaderId)
      documentFrame = { loaderId: frame.loaderId, snapshot: `${frame.securityOrigin}/api/sync/snapshot` }
      log.snapshots.length = 0
      log.page.length = 0
      log.loads += 1
    })
    cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type !== 'error') return
      const line = args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200)
      log.errors.push(line)
      log.page.push(line)
    })
    cdp.on('Page.downloadProgress', ({ state, guid }) => {
      if (state === 'completed') downloads.push(guid)
    })
    for (const domain of ['Page', 'Runtime', 'Network', 'DOM', 'Accessibility']) await cdp.send(`${domain}.enable`)
    await cdp.send('Emulation.setDeviceMetricsOverride', viewport)
    return { id: target.id, cdp, log, running }
  }
  const tabs = new Map([['A', await openTab(first)]])
  let now = tabs.get('A')
  const show = async (each, windowState) => {
    const { windowId } = await each.cdp.send('Browser.getWindowForTarget')
    await each.cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState } })
    const want = windowState === 'minimized' ? 'hidden' : 'visible'
    for (let tries = 0; tries < 40; tries++) {
      const { result } = await each.cdp.send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true })
      if (result.value === want) return
      await sleep(50)
    }
    throw new Error(`the tab did not become ${want}`)
  }
  const newPage = () => fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then(r => r.json())
  const newPageApart = async () => {
    const whole = connect(browserUrl)
    await whole.opened
    const { browserContextId } = await whole.send('Target.createBrowserContext')
    const { targetId } = await whole.send('Target.createTarget', { url: 'about:blank', browserContextId })
    whole.close()
    return { id: targetId, webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/${targetId}` }
  }
  const tab = async (name, { another = false } = {}) => {
    const before = now
    const known = tabs.has(name)
    if (known && another) throw new Error(`tab ${name} is already open; name a new one for another browser`)
    if (!known) tabs.set(name, await openTab(await (another ? newPageApart() : newPage())))
    now = tabs.get(name)
    if (now !== before) await show(before, 'minimized')
    if (known && now !== before) await show(now, 'normal')
    return { opened: !known }
  }
  const closeTab = async name => {
    const old = tabs.get(name)
    if (!old) throw new Error(`no tab ${name} is open; open tabs: ${[...tabs.keys()].join(', ')}`)
    if (old === now) throw new Error(`tab ${name} is the one in use; move to another tab first`)
    tabs.delete(name)
    old.cdp.close()
    await fetch(`http://127.0.0.1:${port}/json/close/${old.id}`)
  }
  const peek = async (origin, expression, use) => {
    const target = await newPage()
    const side = connect(target.webSocketDebuggerUrl)
    try {
      await side.opened
      requestCount.watchTab(side, target.id)
      await side.send('Network.enable')
      await side.send('Page.navigate', { url: `${origin}/version.json` })
      return await use(async () => {
        const { result, exceptionDetails } = await side.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
        return result.value
      })
    } finally {
      side.close()
      await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`)
    }
  }
  const cdp = { send: (method, params) => now.cdp.send(method, params), on: (method, listener) => now.cdp.on(method, listener) }
  const resize = wide => cdp.send('Emulation.setDeviceMetricsOverride', Object.assign(viewport, { width: wide }))
  const network = (online, latency = 0) => cdp.send('Network.emulateNetworkConditions', { offline: !online, latency, downloadThroughput: -1, uploadThroughput: -1 })

  const js = async expression => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }

  const quiet = async (limit = 10_000) => {
    const end = Date.now() + limit
    let calm = 0
    while (Date.now() < end && calm < 4) {
      await sleep(125)
      const at = Date.now()
      const busy = now.running.isBusy(at, 4000)
      const ready = await js('document.readyState').catch(() => 'loading')
      calm = !busy && ready === 'complete' ? calm + 1 : 0
    }
  }

  const opening = async start => {
    const tab = now
    const from = Date.now()
    tab.log.trace.length = 0
    await start()
    let isOver = false
    const seen = {}
    const watch = (async () => {
      while (!isOver) {
        const look = await js(`(() => { const at = [...document.querySelectorAll('main input, main textarea, main [role=textbox]')].filter(one => !one.disabled && !one.readOnly && one.getClientRects().length); return { origin: performance.timeOrigin, now: performance.now(), frame: !!document.querySelector('#root .rail-ws'), text: (document.querySelector('main')?.innerText ?? '').length, field: at.length, title: at.some(one => /title/i.test(one.ariaLabel ?? '')) } })()`).catch(() => null)
        if (look && look.origin > from - 50) {
          const when = Math.round(look.origin + look.now - from)
          for (const key of ['frame', 'field', 'title']) if (look[key]) seen[key] ??= when
          if (look.text !== seen.words) { seen.words = look.text; (seen.changes ??= []).push([when, look.text]) }
        }
        await sleep(25)
      }
    })()
    await quiet(15_000)
    const total = Date.now() - from
    isOver = true
    await watch
    const calls = tab.log.trace.filter(line => line.what === 'requestWillBeSent').map(line => { const end = tab.log.trace.find(one => one.id === line.id && /loading/.test(one.what)); return [line.call, line.type, line.at - from, end ? end.at - from : null] })
    return { total, seen, calls }
  }
  const go = url => opening(() => cdp.send('Page.navigate', { url }))
  const reload = () => opening(() => cdp.send('Page.reload'))

  const nodesNamed = async (role, name) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
    const contains = name.startsWith('~')
    const wanted = contains ? name.slice(1).trim() : name
    let nodes
    if (contains) {
      const { nodes: all } = await cdp.send('Accessibility.getFullAXTree')
      nodes = all.filter(n => !n.ignored && n.role?.value === role && holdsName(n.name?.value, wanted))
    } else {
      ({ nodes } = await cdp.send('Accessibility.queryAXTree', { nodeId: root.nodeId, accessibleName: wanted, role }).catch(error => {
        if (/Could not find node/.test(error.message)) return { nodes: [] }
        throw error
      }))
      nodes = nodes.filter(n => !n.ignored)
    }
    const visible = []
    for (const node of nodes) {
      if (!node.backendDOMNodeId) continue
      try {
        const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: node.backendDOMNodeId })
        if (model.width > 0 && model.height > 0) visible.push(node)
      } catch {}
    }
    return visible
  }

  const find = async (role, name, timeout) => {
    const end = Date.now() + timeout
    for (;;) {
      const [node] = await nodesNamed(role, name)
      if (node) return node.backendDOMNodeId
      if (Date.now() > end) return null
      await sleep(150)
    }
  }

  const centre = async backendNodeId => {
    await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {})
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId })
    const [x1, y1, , , x3, y3] = model.border
    return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 }
  }

  const pointer = async (backendNodeId, clicks = 1) => {
    const { x, y } = await centre(backendNodeId)
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: clicks })
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: clicks })
  }

  const onNode = async (backendNodeId, fn) => {
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId })
    const { result } = await cdp.send('Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: fn, returnByValue: true })
    return result.value
  }

  const press = async combo => {
    const parts = combo.split('+')
    const name = parts.pop()
    const modifiers = parts.reduce((sum, part) => sum | (MODIFIERS[part] ?? 0), 0)
    const known = KEYS[name] ?? (name.length === 1 ? { code: `Key${name.toUpperCase()}`, keyCode: name.toUpperCase().charCodeAt(0), text: name } : null)
    if (!known) throw new Error(`unknown key ${name}`)
    const key = known.key ?? name
    const text = modifiers & 6 ? undefined : known.text
    await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code: known.code, windowsVirtualKeyCode: known.keyCode, modifiers, ...(text ? { text } : {}) })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: known.code, windowsVirtualKeyCode: known.keyCode, modifiers })
  }

  const text = () => js('document.body ? document.body.innerText : ""')

  const ariaSnapshot = async () => {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const byId = new Map(nodes.map(n => [n.nodeId, n]))
    const lines = []
    const walk = (node, depth) => {
      const role = node.role?.value
      const name = String(node.name?.value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)
      const shown = !node.ignored && role && !['generic', 'none', 'InlineTextBox', 'StaticText', 'LineBreak'].includes(role)
      if (shown) lines.push(`${'  '.repeat(depth)}${role}${name ? ` "${name}"` : ''}`)
      for (const child of node.childIds ?? []) if (byId.has(child)) walk(byId.get(child), shown ? depth + 1 : depth)
    }
    if (nodes[0]) walk(nodes[0], 0)
    return lines.join('\n').replace(/LEGAN_CODE='?[A-Za-z0-9]+'?/g, 'LEGAN_CODE=<code>') + '\n'
  }

  const screenshot = async (file, clip) => {
    const params = { format: 'png', captureBeyondViewport: false }
    if (clip) params.clip = { ...clip, scale: 1 }
    const { data } = await cdp.send('Page.captureScreenshot', params)
    writeFileSync(file, Buffer.from(data, 'base64'))
  }

  const boxOf = async backendNodeId => {
    await cdp.send('DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {})
    const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId })
    const [x1, y1, , , x3, y3] = model.border
    return { x: x1, y: y1, width: x3 - x1, height: y3 - y1 }
  }

  const setFiles = async (files, selector = 'input[type=file]') => {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
    const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector })
    if (!nodeIds.length) throw new Error(`no ${selector} on the page`)
    await cdp.send('DOM.setFileInputFiles', { nodeId: nodeIds.at(-1), files })
  }

  const allowDownloads = downloadPath => cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath })

  const setSession = async (origin, value) => {
    const { token, family } = cookiesOf(value)
    const cookie = { url: `${origin}/`, secure: true, httpOnly: true, sameSite: 'Lax', path: '/' }
    await cdp.send('Network.setCookie', { ...cookie, name: SESSION_COOKIE, value: token })
    const domain = familyDomain(origin)
    if (domain.includes('.')) await cdp.send('Network.setCookie', { ...cookie, name: FAMILY_COOKIE, value: family, domain: `.${domain}` })
  }

  const session = async origin => {
    const { cookies } = await cdp.send('Network.getCookies', { urls: [`${origin}/`] })
    const held = name => cookies.find(c => c.name === name)?.value
    const family = held(FAMILY_COOKIE)
    return held(SESSION_COOKIE) ? held(SESSION_COOKIE) + (family ? `; ${FAMILY_COOKIE}=${family}` : '') : null
  }

  const signedOutAt = async origin => Number((await cdp.send('Network.getCookies', { urls: [`${origin}/`] })).cookies.find(c => c.name === SIGNED_OUT_COOKIE)?.value) || null
  const clearSession = origin => cdp.send('Network.deleteCookies', { name: SESSION_COOKIE, url: `${origin}/` })
  const forgetCopies = () => cdp.send('Network.clearBrowserCache')

  const close = async () => {
    for (const each of tabs.values()) each.cdp.close()
    await chrome.stop()
  }

  return {
    cdp, get log() { return now.log }, tab, closeTab, peek, downloads, requestCount, js, go, quiet, find, nodesNamed, pointer, onNode, press, text, ariaSnapshot, screenshot, reload,
    boxOf, setFiles, allowDownloads, setSession, session, signedOutAt, clearSession, forgetCopies, close, sleep, resize, network,
  }
}
