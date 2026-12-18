import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { LOCAL_ONLY, nearest } from './steps.mjs'

export const APP_READY = '!!document.querySelector("#root .rail-ws")'
export const SETTLED_RUN = ['done', 'failed', 'stopped', 'waiting_input']
const NAMED_ROLES = ['button', 'link', 'textbox', 'menuitem', 'tab', 'combobox', 'checkbox', 'switch', 'radio', 'option', 'heading', 'dialog', 'menuitemradio', 'menuitemcheckbox', 'listbox', 'searchbox']
const BROWSER_TODAY = "(d => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'))(new Date())"

export function createDriver({ page, site, dir, downloads, account, control, live, saveAccount, note = () => {}, timeout = 8000 }) {
  let shotCount = 0
  let marks = []
  let downloadDir = null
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
  const waitFor = async (check, label, ms = timeout) => {
    const end = Date.now() + ms
    for (;;) {
      if (await check()) return
      if (Date.now() > end) throw new Error(`timed out after ${ms} ms waiting for ${label}`)
      await page.sleep(150)
    }
  }
  const namesOnScreen = async () => {
    const { nodes } = await page.cdp.send('Accessibility.getFullAXTree')
    return nodes.filter(n => !n.ignored && n.name?.value && NAMED_ROLES.includes(n.role?.value)).map(n => `${n.role.value} ${String(n.name.value).replace(/\s+/g, ' ').trim().slice(0, 60)}`)
  }
  const nearby = async wanted => nearest(wanted, await namesOnScreen())
  const onScreen = async (role, name, ms = timeout) => {
    const id = await page.find(role, name, ms)
    if (id) return id
    const close = nearest(name, (await namesOnScreen()).filter(n => n.startsWith(`${role} `)), 3)
    throw new Error(`no ${role} named "${name}" on screen after ${ms} ms${close.length ? `; closest ${role}s: ${close.map(c => `"${c.slice(role.length + 1)}"`).join(', ')}` : ''}`)
  }
  const fillNode = async (id, value) => {
    await page.pointer(id)
    await page.onNode(id, 'function () { if (this.select) this.select(); else { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r) } }')
    if (value === '') await page.press('Backspace')
    else await page.cdp.send('Input.insertText', { text: value })
  }
  const drawMarks = async () => {
    const boxes = []
    for (const mark of marks) boxes.push({ ...(await page.boxOf(mark.id)), note: mark.note })
    await page.js(`(() => { const boxes = ${JSON.stringify(boxes)}; boxes.forEach((b, i) => {
      const ring = document.createElement('div'); ring.dataset.verifyMark = '';
      Object.assign(ring.style, { position: 'fixed', left: (b.x - 4) + 'px', top: (b.y - 4) + 'px', width: (b.width + 8) + 'px', height: (b.height + 8) + 'px', border: '2.5px solid #e5484d', borderRadius: '6px', zIndex: 2147483647, pointerEvents: 'none' });
      const badge = document.createElement('div'); badge.dataset.verifyMark = ''; badge.textContent = String(i + 1);
      Object.assign(badge.style, { position: 'fixed', left: (b.x + b.width - 8) + 'px', top: (b.y - 16) + 'px', width: '22px', height: '22px', borderRadius: '11px', background: '#e5484d', color: '#fff', font: '600 12px/22px system-ui', textAlign: 'center', zIndex: 2147483647, pointerEvents: 'none' });
      document.body.append(ring, badge) }) })()`)
  }
  const shot = async (name, targets = []) => {
    const base = `${String(++shotCount).padStart(2, '0')}-${name.replace(/[^a-z0-9-]+/gi, '-')}`
    let clip
    if (targets.length) {
      const boxes = []
      for (const t of targets) boxes.push(await page.boxOf(await onScreen(t.role, t.name)))
      const pad = 24
      const left = Math.max(0, Math.min(...boxes.map(b => b.x)) - pad)
      const top = Math.max(0, Math.min(...boxes.map(b => b.y)) - pad)
      const right = Math.max(...boxes.map(b => b.x + b.width)) + pad
      const bottom = Math.max(...boxes.map(b => b.y + b.height)) + pad
      clip = { x: left, y: top, width: right - left, height: bottom - top }
    }
    if (marks.length) await drawMarks()
    await page.screenshot(join(dir, `${base}.png`), clip)
    writeFileSync(join(dir, `${base}.aria.txt`), await page.ariaSnapshot())
    if (marks.length) {
      writeFileSync(join(dir, `${base}.notes.md`), marks.map((m, i) => `${i + 1}. ${m.note}`).join('\n') + '\n')
      await page.js('document.querySelectorAll("[data-verify-mark]").forEach(e => e.remove())')
      marks = []
    }
    return `${base}.png`
  }
  const snapshot = () => page.js(`fetch('/api/sync/snapshot', { credentials: 'same-origin' }).then(async r => r.ok ? (await r.json()).records.filter(x => !x.deleted).map(x => ({ collection: x.collection, data: x.data })) : { status: r.status })`)
  const signIn = async email => {
    const address = email || `owner-${randomBytes(4).toString('hex')}@verify-legan.test`
    await page.clearSession(site)
    await page.go(`${site}/login`)
    await fillNode(await onScreen('textbox', 'Email address', 15_000), address)
    await page.pointer(await onScreen('button', 'Continue with email'))
    const codeBox = await onScreen('textbox', 'Sign-in code', 15_000)
    const { code } = await ask('/mail/code', { to: address })
    await fillNode(codeBox, code)
    const landed = async () => (await page.js(APP_READY)) || (await page.find('textbox', 'Workspace name', 0))
    await waitFor(async () => (await landed()) || (await page.find('button', 'Continue', 0)), 'the code to be taken', 20_000)
    if (!(await landed())) {
      const submit = await page.find('button', 'Continue', 0)
      if (submit) await page.pointer(submit).catch(() => {})
    }
    await waitFor(landed, 'the app or the workspace step', 20_000)
    const named = await page.find('textbox', 'Workspace name', 0)
    if (named) {
      await fillNode(named, `Verify ${randomBytes(2).toString('hex')}`)
      await page.pointer(await onScreen('button', 'Create workspace'))
    }
    await waitFor(() => page.js(APP_READY), 'the app to draw', 20_000)
    await page.quiet()
    account.email = address
    account.slug = (await page.js('location.pathname')).split('/')[1]
    account.session = await page.session(site)
    saveAccount(account)
    return { email: address, slug: account.slug }
  }

  const run = async step => {
    if (live && LOCAL_ONLY.includes(step.verb)) throw new Error(`${step.verb} needs the local stack; the live site keeps its secrets on the server`)
    switch (step.verb) {
      case 'sign-in': return signIn(step.email)
      case 'open': await page.go(`${site}${step.path}`); return
      case 'go': await page.go(`${site}/${slug()}${step.route === '/' ? '' : step.route}`); return
      case 'reload': await page.cdp.send('Page.reload'); await page.quiet(15_000); return
      case 'click': await page.pointer(await onScreen(step.role, step.name)); await page.quiet(); return
      case 'find': await onScreen(step.role, step.name); return
      case 'fill': {
        let text = step.text
        if (text === '{bot-token}') {
          if (live) throw new Error('{bot-token} needs the local stack')
          text = (await ask('/telegram/token', {})).token
        }
        await fillNode(await onScreen(step.role, step.name), text)
        return
      }
      case 'type': await page.cdp.send('Input.insertText', { text: step.text }); return
      case 'press': await page.press(step.keys); await page.quiet(); return
      case 'upload': await page.setFiles(step.files.map(f => resolve(f)), step.label ? `input[type=file][aria-label=${JSON.stringify(step.label)}]` : undefined); await page.quiet(); return
      case 'see': await waitFor(async () => (await page.text()).includes(step.text), `"${step.text}" on the page`); return
      case 'see-no': await waitFor(async () => !(await page.text()).includes(step.text), `"${step.text}" to leave the page`); return
      case 'value': {
        let now = null
        try {
          await waitFor(async () => {
            now = await page.onNode(await onScreen(step.role, step.name), 'function () { return "value" in this ? String(this.value) : this.innerText }')
            return (now === step.text) !== step.absent
          }, `${step.role} "${step.name}" to ${step.absent ? 'stop holding' : 'hold'} "${step.text}"`)
        } catch (error) {
          throw new Error(now === null ? error.message : `${error.message}; it holds "${now.slice(0, 120)}"`)
        }
        return
      }
      case 'url': await waitFor(async () => (await page.js('location.href')).includes(step.text), `the address to hold ${step.text}`); return
      case 'server': {
        let rows = []
        const words = step.words.includes('{today}') ? step.words.replaceAll('{today}', await page.js(BROWSER_TODAY)) : step.words
        const holds = row => JSON.stringify(row.data ?? {}).toLowerCase().includes(words.toLowerCase())
        try {
          await waitFor(async () => {
            const answer = await snapshot()
            if (!Array.isArray(answer)) throw new Error(`the server copy answered ${answer.status}; is the page signed in?`)
            rows = answer.filter(r => r.collection === step.collection)
            return step.absent ? !rows.some(holds) : rows.some(holds)
          }, `the server's ${step.collection} to ${step.absent ? 'lose' : 'hold'} "${words}"`)
        } catch (error) {
          const names = rows.map(r => String(r.data?.title ?? r.data?.name ?? r.data?.state ?? '').slice(0, 60)).filter(Boolean)
          throw new Error(`${error.message}; ${rows.length} live ${step.collection}${names.length ? `: ${names.slice(0, 8).join(' | ')}` : ''}`)
        }
        return { records: rows.length }
      }
      case 'wait-run': {
        let last = null
        await waitFor(async () => {
          const answer = await snapshot()
          if (!Array.isArray(answer)) return false
          const runs = answer.filter(r => r.collection === 'agentRuns').sort((a, b) => String(a.data?.createdAt ?? '').localeCompare(String(b.data?.createdAt ?? '')))
          last = runs.at(-1)?.data?.state ?? null
          return SETTLED_RUN.includes(last)
        }, `the newest run to settle (last state ${last ?? 'none'})`, Math.max(timeout, 120_000))
        return { state: last }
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
      case 'mark': marks.push({ id: await onScreen(step.role, step.name), note: step.note }); return
      case 'shot': return { shot: await shot(step.name, step.targets) }
      case 'downloads': downloadDir = downloads ?? join(tmpdir(), 'legan-verify-downloads', randomBytes(4).toString('hex')); await page.allowDownloads(downloadDir); return { into: downloadDir }
      case 'see-download': {
        if (!downloadDir) throw new Error('run the downloads step first')
        let found
        await waitFor(() => (found = existsSync(downloadDir) && readdirSync(downloadDir).find(f => f.endsWith(`.${step.ext}`))), `a .${step.ext} download`, Math.max(timeout, 30_000))
        return { file: join(downloadDir, found) }
      }
      case 'connect-computer': {
        const command = await page.js('[...document.querySelectorAll("[role=dialog] pre, [role=dialog] code, [role=dialog] input, [role=dialog] textarea")].map(e => e.value || e.innerText || "").find(t => t.includes("LEGAN_CODE=")) || ""')
        const code = /LEGAN_CODE=([A-Z0-9]+)/.exec(command)?.[1]
        if (!code) throw new Error('no LEGAN_CODE in the open dialog; open More destinations, then Add computer')
        return ask('/runner', { code, name: step.name })
      }
      case 'stop-computer': return ask('/runner/stop', {})
      case 'telegram-start': {
        const id = await onScreen('link', step.name)
        const href = await page.onNode(id, 'function () { return this.href }')
        const start = new URL(href).searchParams.get('start')
        if (!start) throw new Error(`the link "${step.name}" has no start code`)
        const answer = await ask('/telegram/say', { text: `/start ${start}` })
        return { status: answer.status }
      }
      case 'telegram': { const answer = await ask('/telegram/say', { text: step.text }); return { status: answer.status, result: answer.body?.status ?? null } }
      case 'email': {
        if (!account.email) throw new Error('sign in first; the task email comes from the signed-in address')
        const answer = await ask('/email', { from: account.email, subject: step.subject, text: step.text })
        return { status: answer.status, result: answer.body?.status ?? null }
      }
      case 'note': note(step.line); return
      default: throw new Error(`no driver for step ${step.verb}`)
    }
  }

  return { run, shot, nearby, signIn }
}
