import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromeStopper, findChrome } from '../../../app/scripts/chrome.mjs'
import { heavySlot } from '../../../app/scripts/heavy-slot.mjs'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const SESSION_COOKIE = '__Host-legan_session'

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
    '--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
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

export async function openBrowser({ width = 1440, height = 900, scale = 2, slot = { label: 'node ci/verify.mjs drive' } } = {}) {
  await heavySlot(slot.label, { alongside: true, reason: slot.reason })
  const chrome = startChrome({ width, height })
  const browserUrl = await chrome.endpoint
  const port = new URL(browserUrl).port
  let target
  for (let tries = 0; tries < 50 && !target; tries++) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])
    target = list.find(t => t.type === 'page')
    if (!target) await sleep(100)
  }
  if (!target) throw new Error('Chrome opened no page')
  const cdp = connect(target.webSocketDebuggerUrl)
  await cdp.opened
  const log = { calls: [], errors: [], failed: [], page: [] }
  const requests = new Map()
  const inflight = new Map()
  cdp.on('Network.requestWillBeSent', ({ requestId, request, type }) => {
    if (type !== 'EventSource' && !/[?&]wait=1(?:&|$)/.test(request.url)) inflight.set(requestId, Date.now())
    if (/\/api\//.test(request.url) && request.method !== 'GET') requests.set(requestId, `${request.method} ${shortPath(request.url)}`)
  })
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    if (requests.has(requestId)) log.calls.push(`${requests.get(requestId)} ${response.status}`)
    if (response.status >= 400) log.failed.push(`${response.status} ${shortPath(response.url)}`)
  })
  const settle = ({ requestId }) => {
    inflight.delete(requestId)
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
    if (!frame.parentId) log.page.length = 0
  })
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type !== 'error') return
    const line = args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 200)
    log.errors.push(line)
    log.page.push(line)
  })
  const downloads = []
  cdp.on('Page.downloadProgress', ({ state, guid }) => {
    if (state === 'completed') downloads.push(guid)
  })
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('DOM.enable')
  await cdp.send('Accessibility.enable')
  const viewport = { width, height, deviceScaleFactor: scale, mobile: false }
  await cdp.send('Emulation.setDeviceMetricsOverride', viewport)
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
      const now = Date.now()
      const busy = [...inflight.values()].some(started => now - started < 4000)
      const ready = await js('document.readyState').catch(() => 'loading')
      calm = !busy && ready === 'complete' ? calm + 1 : 0
    }
  }

  const go = async url => {
    await cdp.send('Page.navigate', { url })
    await quiet(15_000)
  }

  const nodesNamed = async (role, name) => {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 })
    const contains = name.startsWith('~')
    const wanted = contains ? name.slice(1).trim().toLowerCase() : name
    let nodes
    if (contains) {
      const { nodes: all } = await cdp.send('Accessibility.getFullAXTree')
      nodes = all.filter(n => !n.ignored && n.role?.value === role && String(n.name?.value ?? '').toLowerCase().includes(wanted))
    } else {
      ({ nodes } = await cdp.send('Accessibility.queryAXTree', { nodeId: root.nodeId, accessibleName: wanted, role }))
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

  const setSession = (origin, value) => cdp.send('Network.setCookie', {
    name: SESSION_COOKIE, value, url: `${origin}/`, secure: true, httpOnly: true, sameSite: 'Lax', path: '/',
  })

  const session = async origin => {
    const { cookies } = await cdp.send('Network.getCookies', { urls: [`${origin}/`] })
    return cookies.find(c => c.name === SESSION_COOKIE)?.value ?? null
  }

  const clearSession = origin => cdp.send('Network.deleteCookies', { name: SESSION_COOKIE, url: `${origin}/` })

  const close = async () => {
    cdp.close()
    await chrome.stop()
  }

  return {
    cdp, log, downloads, js, go, quiet, find, nodesNamed, pointer, onNode, press, text, ariaSnapshot, screenshot,
    boxOf, setFiles, allowDownloads, setSession, session, clearSession, close, sleep, resize, network,
  }
}
