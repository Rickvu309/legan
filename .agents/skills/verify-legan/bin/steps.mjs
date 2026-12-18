import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'

export const APP_READY = '!!document.querySelector("#root .rail-ws")'

export const VERBS = {
  'sign-in [email]': 'the real /login flow: email, the code from the captured mail, and a workspace name for a new account',
  'open <path>': 'a path on the site, such as /login or /',
  'go <route>': 'a route in the workspace, such as /workbench or /settings/agents',
  'reload': 'reload the page',
  'click <role> <name>': 'click the control with that ARIA role and accessible name; ~name matches part of the name',
  'fill <role> <name> = <text>': 'replace the value of that field; {bot-token} types the stand-in Telegram bot token',
  'type <text>': 'type into the focused field',
  'press <keys>': 'press keys such as Enter, Escape, Mod+Enter',
  'upload <file>[, <file>]': 'set files on the last file input on the page',
  'find <role> <name>': 'wait until that control is on screen',
  'see <text>': 'wait until the page text holds it',
  'see-no <text>': 'wait until the page text no longer holds it',
  'url <text>': 'wait until the address holds it',
  'wait <ms>': 'pause',
  'mark <role> <name> = <note>': 'add a numbered callout on that control for the next shot',
  'shot <name> [of <role> <name> [and <role> <name>]]': 'a screenshot at 2x and an ARIA snapshot, cropped around the named controls',
  'downloads': 'save downloads from now on into the drive folder',
  'see-download <ext>': 'wait until a downloaded file with that extension is in the drive folder',
  'connect-computer': 'read the code from the open Add computer dialog and pair the real runner with it',
  'stop-computer': 'stop the runner this run started',
  'telegram-start <name>': 'send /start with the code from the link with that name, as the Telegram user',
  'telegram <text>': 'send a Telegram message to the connected bot as the Telegram user',
  'email <subject> = <text>': 'send a task email from the signed-in address to task@in.legan.app',
  'note <line>': 'add a line to proof.md',
}

const roleAndName = rest => {
  const space = rest.indexOf(' ')
  if (space < 1) throw new Error('name a role and a name, such as: click button Continue')
  return [rest.slice(0, space), rest.slice(space + 1).trim()]
}

const splitValue = rest => {
  const at = rest.indexOf(' = ')
  if (at < 0) throw new Error('separate the value with " = "')
  return [rest.slice(0, at), rest.slice(at + 3)]
}

const words = text => text.toLowerCase().replace(/^~/, '').split(/\s+/).filter(w => w.length > 2)

export function createDriver({ page, site, dir, account, control, live, saveAccount, timeout = 8000 }) {
  let shotCount = 0
  let marks = []
  let downloadDir = null
  const slug = () => {
    if (!account.slug) throw new Error('no workspace yet: start with sign-in, or pass --slug')
    return account.slug
  }
  const needControl = verb => {
    if (live) throw new Error(`${verb} needs the local stack; the live site keeps its secrets on the server`)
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
  const onScreen = async (role, name, ms = timeout) => {
    const id = await page.find(role, name, ms)
    if (!id) throw new Error(`no ${role} named "${name}" on screen`)
    return id
  }
  const fillNode = async (id, value) => {
    await page.pointer(id)
    await page.onNode(id, 'function () { if (this.select) this.select(); else { const r = document.createRange(); r.selectNodeContents(this); const s = getSelection(); s.removeAllRanges(); s.addRange(r) } }')
    if (value === '') await page.press('Backspace')
    else await page.cdp.send('Input.insertText', { text: value })
  }
  const shot = async (name, target) => {
    const base = `${String(++shotCount).padStart(2, '0')}-${name.replace(/[^a-z0-9-]+/gi, '-')}`
    let clip
    if (target) {
      const boxes = []
      for (const part of target.split(' and ')) {
        const [role, label] = roleAndName(part.trim())
        boxes.push(await page.boxOf(await onScreen(role, label)))
      }
      const pad = 24
      const left = Math.min(...boxes.map(b => b.x)) - pad
      const top = Math.min(...boxes.map(b => b.y)) - pad
      const right = Math.max(...boxes.map(b => b.x + b.width)) + pad
      const bottom = Math.max(...boxes.map(b => b.y + b.height)) + pad
      clip = { x: Math.max(0, left), y: Math.max(0, top), width: right - Math.max(0, left), height: bottom - Math.max(0, top) }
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
  const signIn = async email => {
    needControl('sign-in')
    const address = email || `owner-${randomBytes(4).toString('hex')}@verify-legan.test`
    await page.go(`${site}/login`)
    await fillNode(await onScreen('textbox', 'Email address', 15_000), address)
    await page.pointer(await onScreen('button', 'Continue with email'))
    const codeBox = await onScreen('textbox', 'Sign-in code', 15_000)
    const { code } = await ask('/mail/code', { to: address })
    await fillNode(codeBox, code)
    await page.sleep(1000)
    const submit = await page.find('button', 'Continue', 0)
    if (submit) await page.pointer(submit).catch(() => {})
    await waitFor(async () => (await page.js(APP_READY)) || (await page.find('textbox', 'Workspace name', 0)), 'the app or the workspace step', 20_000)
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
    const space = step.indexOf(' ')
    const verb = space < 0 ? step : step.slice(0, space)
    const rest = space < 0 ? '' : step.slice(space + 1).trim()
    switch (verb) {
      case 'sign-in': return signIn(rest)
      case 'open': await page.go(`${site}${rest}`); return
      case 'go': await page.go(`${site}/${slug()}${rest === '/' ? '' : rest}`); return
      case 'reload': await page.cdp.send('Page.reload'); await page.quiet(15_000); return
      case 'click': { const [role, name] = roleAndName(rest); await page.pointer(await onScreen(role, name)); await page.quiet(); return }
      case 'fill': {
        const [target, value] = splitValue(rest)
        const [role, name] = roleAndName(target)
        let text = value
        if (value === '{bot-token}') { needControl('{bot-token}'); text = (await ask('/telegram/token', {})).token }
        await fillNode(await onScreen(role, name), text)
        return
      }
      case 'type': await page.cdp.send('Input.insertText', { text: rest }); return
      case 'press': await page.press(rest); await page.quiet(); return
      case 'upload': await page.setFiles(rest.split(/,\s*/).map(f => resolve(f))); await page.quiet(); return
      case 'find': { const [role, name] = roleAndName(rest); await onScreen(role, name); return }
      case 'see': await waitFor(async () => (await page.text()).includes(rest), `"${rest}" on the page`); return
      case 'see-no': await waitFor(async () => !(await page.text()).includes(rest), `"${rest}" to leave the page`); return
      case 'url': await waitFor(async () => (await page.js('location.href')).includes(rest), `the address to hold ${rest}`); return
      case 'wait': await page.sleep(Number(rest)); return
      case 'mark': { const [target, note] = splitValue(rest); const [role, name] = roleAndName(target); marks.push({ id: await onScreen(role, name), note }); return }
      case 'shot': { const [name, target] = rest.split(/ of /); return { shot: await shot(name.trim() || 'screen', target?.trim()) } }
      case 'downloads': downloadDir = join(dir, 'downloads'); await page.allowDownloads(downloadDir); return { into: downloadDir }
      case 'see-download': {
        if (!downloadDir) throw new Error('run the downloads step first')
        const ext = rest.replace(/^\./, '')
        let found
        await waitFor(() => (found = existsSync(downloadDir) && readdirSync(downloadDir).find(f => f.endsWith(`.${ext}`))), `a .${ext} download`, 30_000)
        return { file: join(downloadDir, found) }
      }
      case 'connect-computer': {
        needControl(verb)
        const command = await page.js('[...document.querySelectorAll("[role=dialog] pre, [role=dialog] code, [role=dialog] input, [role=dialog] textarea")].map(e => e.value || e.innerText || "").find(t => t.includes("LEGAN_CODE=")) || ""')
        const code = /LEGAN_CODE=([A-Z0-9]+)/.exec(command)?.[1]
        if (!code) throw new Error('no LEGAN_CODE in the open dialog; open More destinations, then Add computer')
        return ask('/runner', { code, name: rest || 'Verify computer' })
      }
      case 'stop-computer': needControl(verb); return ask('/runner/stop', {})
      case 'telegram-start': {
        needControl(verb)
        const id = await onScreen('link', rest)
        const href = await page.onNode(id, 'function () { return this.href }')
        const start = new URL(href).searchParams.get('start')
        if (!start) throw new Error(`the link "${rest}" has no start code`)
        const answer = await ask('/telegram/say', { text: `/start ${start}` })
        return { status: answer.status }
      }
      case 'telegram': { needControl(verb); const answer = await ask('/telegram/say', { text: rest }); return { status: answer.status, result: answer.body?.status ?? null } }
      case 'email': {
        needControl(verb)
        if (!account.email) throw new Error('sign in first; the task email comes from the signed-in address')
        const [subject, text] = splitValue(rest)
        const answer = await ask('/email', { from: account.email, subject, text })
        return { status: answer.status, result: answer.body?.status ?? null }
      }
      case 'note': appendFileSync(join(dir, '..', 'proof.md'), `- ${rest}\n`); return
      default: throw new Error(`unknown step "${verb}"; verify-legan drive --help lists the steps`)
    }
  }

  const nearby = async wanted => {
    const { nodes } = await page.cdp.send('Accessibility.getFullAXTree')
    const want = words(wanted)
    const named = nodes.filter(n => !n.ignored && n.name?.value && ['button', 'link', 'textbox', 'menuitem', 'tab', 'combobox', 'checkbox', 'switch', 'radio', 'option', 'heading', 'dialog', 'menuitemradio', 'menuitemcheckbox'].includes(n.role?.value))
    const scored = named.map(n => ({ text: `${n.role.value} ${String(n.name.value).replace(/\s+/g, ' ').slice(0, 60)}`, score: want.filter(w => String(n.name.value).toLowerCase().includes(w)).length }))
    return [...new Set(scored.sort((a, b) => b.score - a.score).slice(0, 8).map(s => s.text))]
  }

  return { run, shot, nearby, signIn }
}

export function readSteps(file) {
  return readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(Boolean)
}
