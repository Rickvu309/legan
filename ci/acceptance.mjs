import { spawn, spawnSync } from 'node:child_process'
import { createHash, createHmac, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createApi, followRun, newRequestId } from '../app/src/lib/remote/index.js'
import { agentCalls, agentCommand, freePort, mailbox, SECRETS, serverProcess, startPostgres, startTelegram } from './acceptance/local.mjs'
import { createRecord } from './acceptance/record.mjs'

const USAGE = `Usage:
  node ci/acceptance.mjs [--out <dir>] [--model haiku] [--stand-in] [--quick]
  node ci/acceptance.mjs --site https://legan.app --cookie-file <path> [--second-cookie-file <path>] [--out <dir>] [--model haiku] [--stand-in]

Local mode (no --site) starts the server from server/ on an embedded Postgres, with sign-in and reply mail
captured to a file, a local stand-in for Telegram's API and both channels on, and pairs the real runner.
--stand-in uses a stand-in agent for every run, so no claude is needed. --quick keeps only the machinery steps.
Live mode drives a deployed site with the session in --cookie-file and skips what needs the server's secrets.`

const STORE_COLLECTIONS = new Set(['settings', 'storeValues', 'storeOrder'])
const STARTER_COLLECTIONS = new Set([...STORE_COLLECTIONS, 'connections', 'deckTemplates', 'documentGuidelines', 'documentTemplates', 'labelMeta', 'labels', 'orgPeople', 'people', 'sessions'])

export function parseCli(argv) {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        site: { type: 'string' },
        'cookie-file': { type: 'string' },
        'second-cookie-file': { type: 'string' },
        out: { type: 'string' },
        model: { type: 'string', default: 'haiku' },
        'stand-in': { type: 'boolean', default: false },
        quick: { type: 'boolean', default: false },
        claude: { type: 'string' },
        help: { type: 'boolean', default: false },
      },
      allowPositionals: false,
    })
  } catch (error) {
    return { error: error.message }
  }
  const v = parsed.values
  if (v.help) return { help: true }
  if (!/^[a-z0-9][a-z0-9._:-]{0,63}$/i.test(v.model)) return { error: `--model "${v.model}" is not a model name` }
  if (v.site === undefined) {
    if (v['cookie-file'] || v['second-cookie-file']) return { error: '--cookie-file and --second-cookie-file go with --site' }
    return { mode: 'local', out: v.out ?? null, model: v.model, standIn: v['stand-in'], quick: v.quick, claude: v.claude ?? null }
  }
  let site
  try {
    site = new URL(v.site)
  } catch {
    return { error: `--site "${v.site}" is not a URL` }
  }
  if (site.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(site.hostname)) return { error: '--site must be https' }
  if (site.pathname !== '/' || site.search || site.hash) return { error: '--site is the origin only, like https://legan.app' }
  if (!v['cookie-file']) return { error: 'live mode needs --cookie-file with the session cookie of an account the lead signed in' }
  if (v.quick) return { error: '--quick is for local mode' }
  return { mode: 'live', site: site.origin, cookieFile: v['cookie-file'], secondCookieFile: v['second-cookie-file'] ?? null, out: v.out ?? null, model: v.model, standIn: v['stand-in'], quick: false, claude: v.claude ?? null }
}

export function readCookie(file) {
  const text = readFileSync(file, 'utf8').trim()
  if (!text) throw new Error(`${file} is empty`)
  const line = text.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#')) ?? ''
  const pair = line.replace(/^cookie:\s*/i, '').split(';').map(p => p.trim()).find(p => p.startsWith('__Host-legan_session=')) ?? line
  if (pair.includes('=')) return pair.split(';')[0]
  return `__Host-legan_session=${pair}`
}

export const OWN_COMPUTER = 'Acceptance computer'

export function sortComputers(computers) {
  const offline = computers.filter(c => c.status !== 'online')
  return { leftovers: offline.filter(c => c.name === OWN_COMPUTER), others: offline.filter(c => c.name !== OWN_COMPUTER) }
}

export const nameComputers = list => list.map(c => `“${c.name}” (${c.id}${c.lastSeenAt ? `, last seen ${c.lastSeenAt}` : ''})`).join(', ')

export async function removeLeftovers(api, computers, say) {
  const { leftovers, others } = sortComputers(computers)
  for (const c of leftovers) await api.machines.remove(c.id)
  if (leftovers.length) say(`Removed ${leftovers.length} offline “${OWN_COMPUTER}” left by an earlier run: ${leftovers.map(c => c.id).join(', ')}.`)
  if (others.length) say(`Left alone, offline: ${nameComputers(others)}. The script never touches them. If one comes online during the run, step g5 fails and says so.`)
  return { removed: leftovers.map(c => c.id), others: others.map(c => c.id) }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function until(check, label, ms = 30_000, every = 250) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out after ${Math.round(ms / 1000)}s waiting for ${label}`)
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const TERMINAL = ['done', 'failed', 'stopped', 'waiting_input', 'lost']
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CLAUDE_AGENT_SDK_|CLAUDE_EFFORT|LEGAN_)/.test(k)))

export function refuseOnlineComputers(computers) {
  const online = computers.filter(computer => computer.status === 'online').length
  if (!online) return null
  return `This account already has ${online} computer${online === 1 ? '' : 's'} online. The run pairs its own computer, and a second runner on the same account makes steps c1, g4 and g5 fail. Stop the other runner or remove that computer in Settings, Computers, then run again.`
}

function browser(server, origin, cookie = '') {
  const jar = { cookie }
  const fetchAs = async (url, init = {}) => {
    const headers = new Headers(init.headers)
    headers.set('origin', origin)
    if (jar.cookie) headers.set('cookie', jar.cookie)
    const res = await fetch(new URL(url, server), { ...init, headers, redirect: 'manual' })
    for (const c of res.headers.getSetCookie?.() ?? []) {
      if (!c.startsWith('__Host-legan_session=')) continue
      jar.cookie = /Max-Age=0/i.test(c) ? '' : c.split(';')[0]
    }
    return res
  }
  class NodeXhr {
    constructor() {
      this.upload = {}
      this.headers = {}
    }
    open(method, url) {
      this.method = method
      this.url = url
    }
    setRequestHeader(n, v) {
      this.headers[n] = v
    }
    send(form) {
      fetchAs(this.url, { method: this.method, headers: this.headers, body: form })
        .then(async res => {
          const size = form.get('file')?.size ?? 0
          this.upload.onprogress?.({ lengthComputable: true, loaded: size, total: size })
          this.status = res.status
          this.responseText = await res.text()
          this.onload?.()
        })
        .catch(() => this.onerror?.())
    }
    abort() {}
  }
  let signedOut = 0
  const api = createApi({ fetch: fetchAs, XMLHttpRequest: NodeXhr, onSignedOut: () => signedOut++ })
  const json = async (method, path, body) => {
    const res = await fetchAs(`/api${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const text = await res.text()
    let data = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {}
    return { status: res.status, data }
  }
  const snapshot = async () => {
    const { status, data } = await json('GET', '/sync/snapshot')
    if (status !== 200) throw new Error(`snapshot answered ${status}`)
    return data
  }
  const records = async collection => (await snapshot()).records.filter(r => r.collection === collection && !r.deleted)
  const record = async (collection, id) => (await records(collection)).find(r => r.id === id) ?? null
  let mutation = 0
  const mutate = async mutations => {
    const { status, data } = await json('POST', '/sync/mutations', { mutations: mutations.map(m => ({ mutationId: `acc-${Date.now().toString(36)}-${++mutation}`, ...m })) })
    if (status !== 200) throw new Error(`mutations answered ${status}: ${data?.error?.code}`)
    return data.results
  }
  return { api, fetch: fetchAs, json, snapshot, records, record, mutate, jar, signedOut: () => signedOut }
}

function eml({ from, to, subject, messageId, inReplyTo, text, attachment }) {
  const domain = from.split('@')[1]
  const boundary = `acc-${randomBytes(6).toString('hex')}`
  const head = [
    'Authentication-Results: mx.cloudflare.net;',
    ` dkim=pass header.d=${domain} header.s=s1 header.b=acc;`,
    ` spf=pass (mx.cloudflare.net: domain of ${from} designates 192.0.2.10 as permitted sender) smtp.mailfrom=${from};`,
    ` dmarc=pass header.from=${domain} policy.dmarc=reject`,
    `Received: from mail.${domain} (mail.${domain} [192.0.2.10]) by mx.cloudflare.net`,
    `From: Acceptance Owner <${from}>`,
    `To: ${to}`,
    `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId}`,
    ...(inReplyTo ? [`In-Reply-To: ${inReplyTo}`, `References: ${inReplyTo}`] : []),
    'MIME-Version: 1.0',
  ]
  const body = Buffer.from(text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n')
  if (!attachment) return Buffer.from([...head, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n'), 'utf8')
  return Buffer.from([
    ...head,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
    `--${boundary}`,
    `Content-Type: ${attachment.type}; name="${attachment.name}"`,
    `Content-Disposition: attachment; filename="${attachment.name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(attachment.bytes).toString('base64').replace(/.{76}/g, '$&\r\n'),
    `--${boundary}--`,
    '',
  ].join('\r\n'), 'utf8')
}

function signedEmail(server, raw, { from, to }) {
  const timestamp = String(Math.floor(Date.now() / 1000))
  const signature = createHmac('sha256', SECRETS.email).update(`v1\n${timestamp}\n${from}\n${to}\n${raw.byteLength}\n${sha(raw)}`).digest('hex')
  return fetch(`${server}/api/channels/email/inbound`, {
    method: 'POST',
    headers: {
      'content-type': 'message/rfc822',
      'x-legan-envelope-from': from,
      'x-legan-envelope-to': to,
      'x-legan-raw-size': String(raw.byteLength),
      'x-legan-timestamp': timestamp,
      'x-legan-signature': `v1=${signature}`,
    },
    body: raw,
  })
}

function telegramUpdate(server, telegram, update) {
  const hook = telegram.webhooks.get(SECRETS.botToken)
  if (!hook) throw new Error('the bot has no webhook set')
  return fetch(`${server}${new URL(hook.url).pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': hook.secret },
    body: JSON.stringify(update),
  })
}

async function docxFrom(paragraphs) {
  const require = createRequire(join(import.meta.dirname, '../server/package.json'))
  const { default: JSZip } = await import(require.resolve('jszip'))
  const zip = new JSZip()
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body>${paragraphs.map(p => `<w:p><w:r><w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`)
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

const SALES_CSV = [
  'month,product,cups,revenue_vnd',
  'January,Oat latte,1840,82800000',
  'January,Cold brew,1210,48400000',
  'February,Oat latte,1610,72450000',
  'February,Cold brew,1390,55600000',
  'March,Oat latte,2290,103050000',
  'March,Cold brew,1720,68800000',
].join('\n') + '\n'
const NOTES_MD = [
  '# Customer notes, Q1',
  '',
  'Customers at the Nguyen Hue shop asked for a smaller oat latte size in February.',
  'The March "bring a friend" promotion ran for two weeks and doubled weekend visits.',
  'Cold brew sold out on 14 days in March because the shop made only 80 cups a day.',
  'Three regulars said the new pastry case blocks the queue.',
].join('\n') + '\n'
const TARGETS = [
  'Q1 targets set in December',
  'Revenue target for the quarter: 420 million VND.',
  'Open a second cold brew batch if a day sells out more than 10 times in a month.',
  'Owner: Linh, shop manager.',
]
const FACTS = [
  { label: 'March as the strongest month', test: t => /march/i.test(t) },
  { label: 'a revenue total or a monthly figure from sales-q1.csv', test: t => /(430|431|171|128|103[.,]?0|82[.,]8|72[.,]45|68[.,]8|55[.,]6|48[.,]4)/.test(t.replace(/\s/g, '')) },
  { label: 'the cold brew sell-outs from customer-notes.md', test: t => /sold out|sell-?out|sells out|14 days/i.test(t) },
  { label: 'the 420 million target from q1-targets.docx', test: t => /420/.test(t) },
]

async function main() {
  const options = parseCli(process.argv.slice(2))
  if (options.help) {
    console.log(USAGE)
    return 0
  }
  if (options.error) {
    console.error(`${options.error}\n\n${USAGE}`)
    return 64
  }
  const local = options.mode === 'local'
  let preflight = null
  if (!local) {
    const api = browser(options.site, options.site, readCookie(options.cookieFile)).api
    const computers = await api.machines.list().catch(() => [])
    const refusal = refuseOnlineComputers(computers)
    if (refusal) {
      console.error(refusal)
      return 2
    }
    preflight = await removeLeftovers(api, computers, line => console.log(line))
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = resolve(options.out ?? join('acceptance-out', stamp))
  mkdirSync(outDir, { recursive: true })
  const work = mkdtempSync(join(tmpdir(), 'legan-acceptance-'))
  const realClaude = options.standIn ? '' : options.claude ?? spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim()
  if (!options.standIn && !realClaude) {
    console.error('No claude on PATH. Install Claude Code, pass --claude <path>, or use --stand-in.')
    return 1
  }
  const real = !options.standIn
  const ask = (marker, text) => (real ? text : `[stand-in:${marker}] ${text}`)

  const cleanup = []
  let server = null
  let telegram = null
  let site = options.site
  let origin = options.site
  if (local) {
    const pg = await startPostgres(work)
    cleanup.push(() => pg.stop())
    telegram = await startTelegram()
    cleanup.push(() => telegram.stop())
    const port = await freePort()
    origin = 'http://localhost:8788'
    server = serverProcess({ work, databaseUrl: pg.url, port, origin, telegramUrl: telegram.url })
    cleanup.push(() => server.stop())
    await server.start()
    site = server.url
  }
  const mail = local ? mailbox(server.mailLog) : null
  const agent = agentCommand(work, realClaude)
  const runners = []
  const runnerHome = join(work, 'runner-home')
  const runnerCli = (args, show = false) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, '../runner/cli.mjs'), ...args], {
      env: { ...cleanEnv(), LEGAN_HOME: runnerHome, LEGAN_CLAUDE: agent.path, LEGAN_CODEX: join(work, 'no-codex'), ACCEPTANCE_AGENT_CALLS: agent.calls, ACCEPTANCE_REAL_CLAUDE: realClaude, ACCEPTANCE_SLOW_MS: '9000' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    runners.push(child)
    let output = ''
    child.stdout.on('data', d => (output += d))
    child.stderr.on('data', d => (output += d))
    if (show) child.stdout.on('data', () => {})
    const exited = new Promise(ok => child.on('close', code => ok(code)))
    return { child, exited, output: () => output }
  }
  const paired = new Set()
  const pairRunner = async (code, name = OWN_COMPUTER) => {
    const run = runnerCli(['pair', code, '--server', site, '--name', name])
    const exit = await run.exited
    if (exit !== 0) return { exit, id: null }
    const { machineId } = JSON.parse(readFileSync(join(runnerHome, 'runner.json'), 'utf8'))
    paired.add(machineId)
    return { exit, id: machineId }
  }
  cleanup.unshift(async () => {
    for (const c of runners) if (c.exitCode === null) c.kill('SIGKILL')
    for (const c of agentCalls(agent.calls)) {
      try {
        process.kill(c.pid, 'SIGKILL')
      } catch {}
    }
  })

  const record = createRecord({
    dir: outDir,
    title: `Legan Beta acceptance, ${local ? 'local' : 'live'} mode`,
    intro: [
      `- Site: ${local ? `a local server from server/ at ${site} (embedded Postgres, mail captured to a file, Telegram API stand-in)` : site}`,
      `- Agent: ${real ? `the real Claude Code (${realClaude}) with --model ${options.model}, plus a stand-in agent for the machinery cases` : 'a stand-in agent for every run (--stand-in)'}`,
      `- Commit: ${spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', cwd: import.meta.dirname }).stdout.trim() || 'unknown'}`,
      ...(preflight ? [`- Computers before the run: none online, ${preflight.removed.length} offline leftover${preflight.removed.length === 1 ? '' : 's'} of an earlier run removed${preflight.removed.length ? ` (${preflight.removed.join(', ')})` : ''}, ${preflight.others.length} other offline left alone${preflight.others.length ? ` (${preflight.others.join(', ')})` : ''}`] : []),
      '- The record holds ids, states, counts, sizes and types. It never holds document bodies, codes, tokens or cookies.',
    ],
  })
  const step = record.step
  const S = { key: local ? 'ACC' : `ACC${randomBytes(2).toString('hex').toUpperCase()}` }
  const startedRuns = []

  const followUntil = async (b, runId, states, ms) => {
    const seen = []
    const follower = followRun({ api: b.api, runId, onEvents: list => void seen.splice(0, seen.length, ...list) })
    let last = null
    await until(async () => {
      last = await b.api.runs.get(runId)
      follower.update({ id: runId, events: last.lastSeq })
      return states.includes(last.state)
    }, `run ${runId} to reach ${states.join(' or ')}`, ms, 500)
    follower.update({ id: runId, events: last.lastSeq })
    await follower.idle?.()
    await until(() => follower.events().length >= last.lastSeq, 'the follower to hold every event', 10_000, 100).catch(() => {})
    follower.stop()
    return { run: last, events: follower.events() }
  }
  const realMs = real ? 420_000 : 60_000
  const finishRun = async (b, ctx, runId, ms) => {
    let result = await followUntil(b, runId, TERMINAL, ms)
    if (result.run.state !== 'waiting_input') return result
    ctx.fact('Legan asked', result.run.question)
    const next = await b.api.runs.answer(runId, { requestId: newRequestId(), text: real ? 'Use your best judgement and go ahead without asking again.' : '[stand-in:answer] Go ahead.' })
    startedRuns.push(next.id)
    ctx.did('answered the question once with “Use your best judgement and go ahead without asking again.”')
    result = await followUntil(b, next.id, TERMINAL, ms)
    return { ...result, answeredFrom: runId }
  }
  const callsFor = folderPart => agentCalls(agent.calls).filter(c => !c.ended && c.cwd.includes(folderPart))
  const seqOk = events => events.every((e, i) => e.seq === i + 1)
  const saveFile = async (b, url, name) => {
    const res = await b.fetch(url)
    const bytes = new Uint8Array(await res.arrayBuffer())
    writeFileSync(join(outDir, name), bytes)
    return { status: res.status, type: res.headers.get('content-type'), disposition: res.headers.get('content-disposition'), bytes }
  }
  const soffice = [process.env.SOFFICE, join(homedir(), '.cache/pptx-tools/bin/soffice'), 'soffice'].find(p => p && (p === 'soffice' ? spawnSync('sh', ['-c', 'command -v soffice']).status === 0 : existsSync(p)))
  const render = (file, ctx) => {
    if (!soffice) return ctx.fact('render', 'LibreOffice not found, not rendered')
    const pdf = spawnSync(soffice, ['--headless', `-env:UserInstallation=file://${join(work, 'lo-profile')}`, '--convert-to', 'pdf', '--outdir', outDir, join(outDir, file)], { encoding: 'utf8', timeout: 120_000 })
    const pdfName = file.replace(/\.[a-z]+$/, '.pdf')
    if (pdf.status !== 0 || !existsSync(join(outDir, pdfName))) return ctx.check('LibreOffice opens the file', false, (pdf.stderr || pdf.stdout || '').slice(0, 200))
    ctx.check('LibreOffice opens the file and converts it to PDF', true)
    const png = spawnSync('pdftoppm', ['-png', '-r', '60', join(outDir, pdfName), join(outDir, file.replace(/\.[a-z]+$/, ''))], { encoding: 'utf8', timeout: 120_000 })
    ctx.fact('rendered pages', png.status === 0 ? readdirSync(outDir).filter(f => f.startsWith(file.replace(/\.[a-z]+$/, '')) && f.endsWith('.png')).join(', ') : `pdftoppm failed, PDF kept as ${pdfName}`)
  }

  let A = null
  let B = null
  const leaveAsFound = async ctx => {
    ctx.did(`removed every computer this run paired (${paired.size}) and put settings/computer back as it was`)
    for (const id of paired) {
      const res = await A.json('DELETE', `/machines/${id}`, {})
      ctx.check(`computer ${id} is removed`, res.status === 204, `answered ${res.status}`)
    }
    if (S.settingsBefore) {
      const [r] = await A.mutate([S.settingsBefore.data ? { op: 'put', collection: 'settings', id: 'computer', data: S.settingsBefore.data } : { op: 'delete', collection: 'settings', id: 'computer' }])
      ctx.check(S.settingsBefore.data ? 'settings/computer holds its value from before the run' : 'settings/computer is deleted, as before the run', r.status === 'applied', r.status)
    }
    const left = (await A.api.machines.list()).filter(c => paired.has(c.id))
    ctx.check('no computer this run paired is left on the account', left.length === 0, nameComputers(left))
    ctx.fact('computers on the account after the run', (await A.api.machines.list()).map(c => `${c.name} ${c.id} ${c.status}`).join(', ') || 'none')
    const made = (await A.snapshot()).records.filter(r => !r.deleted && !S.startIds.has(`${r.collection}/${r.id}`))
    const byCollection = made.reduce((m, r) => ({ ...m, [r.collection]: (m[r.collection] ?? 0) + 1 }), {})
    ctx.fact('left on the account on purpose', local ? 'nothing: the local stack is deleted' : 'the records this run made, as evidence for this record and the second-account check')
    ctx.fact('records this run made, by collection', byCollection)
    ctx.fact('work items this run made', made.filter(r => r.collection === 'issues').map(r => r.id).join(', ') || 'none')
  }
  let tornDown = null
  const tearDown = () => (tornDown ??= (async () => {
    if (A && S.startIds) await step('z1', 'Leave the account as it was found: remove this run’s computers, restore settings', leaveAsFound)
    record.render()
    for (const fn of cleanup) await Promise.resolve().then(fn).catch(() => {})
    if (local) rmSync(work, { recursive: true, force: true })
  })())
  const interrupted = signal => {
    console.error(`\n${signal}: cleaning up before exit, removing ${paired.size} computer${paired.size === 1 ? '' : 's'} this run paired`)
    tearDown().finally(() => process.exit(130))
  }
  process.once('SIGINT', interrupted)
  process.once('SIGTERM', interrupted)
  try {
    await step('a1', 'Sign in to a new workspace', async ctx => {
      if (local) {
        const email = `owner-${randomBytes(4).toString('hex')}@acceptance-shop.vn`
        A = browser(site, origin)
        ctx.did('POST /api/auth/start for a fresh address, read the 6-digit code from the captured sign-in mail, POST /api/auth/verify')
        const started = await A.json('POST', '/auth/start', { email })
        ctx.check('start answers 204', started.status === 204, `answered ${started.status}`)
        const code = await until(() => mail.to(email).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).find(Boolean), 'the sign-in mail', 15_000)
        const verified = await A.json('POST', '/auth/verify', { email, code })
        ctx.check('verify answers 200 with the account', verified.status === 200 && verified.data?.account?.email === email, `answered ${verified.status}`)
        ctx.check('a session cookie was set', A.jar.cookie.startsWith('__Host-legan_session='))
        S.email = email
      } else {
        A = browser(site, origin, readCookie(options.cookieFile))
        ctx.did(`used the session in ${options.cookieFile}`)
      }
      const session = await A.json('GET', '/auth/session')
      ctx.check('GET /api/auth/session answers 200', session.status === 200, `answered ${session.status}`)
      S.accountId = session.data?.account?.id
      S.email ??= session.data?.account?.email
      ctx.fact('account id', S.accountId)
      const snap = await A.snapshot()
      ctx.fact('records in the workspace at start', snap.records.length)
      S.startCounts = snap.records.length
      S.startIds = new Set(snap.records.map(r => `${r.collection}/${r.id}`))
      if (local) ctx.check('the new workspace starts empty', snap.records.length === 0, `${snap.records.length} records`)
    })

    await step('a2', 'Connect a computer', { needs: ['a1'] }, async ctx => {
      const pairing = await A.api.machines.pairingCode()
      ctx.did('POST /api/machines/pairing, then `node runner/cli.mjs pair <code> --server <site>` and `node runner/cli.mjs start` as child processes')
      ctx.check('a pairing code came back with an expiry', typeof pairing.code === 'string' && pairing.code.length === 8 && Boolean(pairing.expiresAt))
      const pair = await pairRunner(pairing.code)
      ctx.check('the runner paired', pair.exit === 0 && Boolean(pair.id), `exit ${pair.exit}`)
      const reuse = await pairRunner(pairing.code, 'Second try')
      ctx.check('the same code cannot pair a second computer', reuse.exit === 1)
      if (!pair.id) return
      S.machineId = pair.id
      S.runner = runnerCli(['start'])
      const computer = await until(async () => (await A.records('computers')).find(c => c.id === S.machineId && c.data.status === 'online'), 'the computer to show online', 30_000)
      const claude = computer.data.agents?.find(a => a.id === 'claude')
      ctx.fact('computer', { id: computer.id, os: computer.data.os, status: computer.data.status, agents: computer.data.agents?.map(a => `${a.id} ${a.version}${a.problem ? ` (${a.problem})` : ''}`) })
      ctx.check('the computers record shows it online with Claude Code usable', Boolean(claude) && !claude.problem)
      const listed = await A.api.machines.list()
      ctx.check('GET /api/machines lists it', listed.some(c => c.id === computer.id && c.status === 'online'))
      if (local) ctx.check('one computer on the account', (await A.records('computers')).length === 1)
    })

    await step('a3', 'Choose the default agent and model for channel work', { needs: ['a1'] }, async ctx => {
      S.settingsBefore = { data: (await A.record('settings', 'computer'))?.data ?? null }
      ctx.fact('settings/computer before', S.settingsBefore.data ? 'set, restored at the end' : 'not set, deleted at the end')
      const [r] = await A.mutate([{ op: 'put', collection: 'settings', id: 'computer', data: { agent: 'claude', models: { claude: options.model } } }])
      ctx.did(`sync put settings/computer = { agent: 'claude', models: { claude: '${options.model}' } }`)
      ctx.check('the settings record is applied', r.status === 'applied', r.status)
    })

    await step('b1', 'Create a project and upload source files', { needs: ['a1'] }, async ctx => {
      S.project = `prj-acc-${randomBytes(3).toString('hex')}`
      const docx = await docxFrom(TARGETS)
      const uploads = [
        { name: 'sales-q1.csv', bytes: new TextEncoder().encode(SALES_CSV), type: 'text/csv', kind: 'csv', lines: SALES_CSV.trim().split('\n') },
        { name: 'customer-notes.md', bytes: new TextEncoder().encode(NOTES_MD), type: 'text/markdown', kind: 'md', lines: NOTES_MD.trim().split('\n').filter(Boolean) },
        { name: 'q1-targets.docx', bytes: docx, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'docx', lines: TARGETS },
      ]
      S.files = []
      for (const u of uploads) {
        const progress = []
        const key = `acc-${S.project}-${u.name}`
        const ref = await A.api.files.upload(new Blob([u.bytes], { type: u.type }), { name: u.name, idempotencyKey: key, onProgress: p => progress.push(p.loaded) })
        const again = await A.api.files.upload(new Blob([u.bytes], { type: u.type }), { name: u.name, idempotencyKey: key })
        ctx.fact(u.name, { id: ref.id, kind: ref.kind, size: ref.size, text: ref.text })
        ctx.check(`${u.name}: kind ${u.kind}, size ${u.bytes.byteLength}, sha256 matches`, ref.kind === u.kind && ref.size === u.bytes.byteLength && ref.sha256 === sha(u.bytes))
        ctx.check(`${u.name}: the same Idempotency-Key gives the same file`, again.id === ref.id)
        ctx.check(`${u.name}: upload progress reached the full size`, progress.at(-1) === u.bytes.byteLength)
        S.files.push({ ...u, ref })
      }
      const at = new Date().toISOString()
      const [put] = await A.mutate([{ op: 'put', collection: 'projects', id: S.project, baseRev: 0, data: {
        id: S.project, name: 'Q1 coffee shop review', client: 'Acceptance Coffee', description: 'Review how the shop did in the first quarter.', status: 'started',
        files: S.files.map(f => ({ id: f.ref.id, fileId: f.ref.id, name: f.ref.name, kind: f.kind === 'csv' ? 'xlsx' : f.kind, size: f.ref.size, addedAt: at.slice(0, 10), addedBy: 'me', usedByLegan: true })),
      } }])
      ctx.did('uploaded sales-q1.csv, customer-notes.md and q1-targets.docx through the browser client (api().files.upload), each twice with one Idempotency-Key, then put the project with the three file ids')
      ctx.check('the project record is applied', put.status === 'applied', put.status)
    })

    await step('b2', 'Check the readable content of the source files', { needs: ['b1'] }, async ctx => {
      for (const f of S.files) {
        const text = await A.api.files.text(f.ref.id)
        const got = text.lines.map(l => l.text)
        const same = got.length === f.lines.length && got.every((l, i) => l === f.lines[i].replace(/\s+/g, ' ').trim() || l === f.lines[i])
        ctx.fact(`${f.ref.name} text`, { status: text.status, lines: text.lines.length, truncated: text.truncated, csvRows: text.lines.filter(l => l.row).length })
        ctx.check(`${f.ref.name}: status ok and every line matches the source`, text.status === 'ok' && same)
        const down = await A.fetch(A.api.files.downloadUrl(f.ref.id))
        const bytes = new Uint8Array(await down.arrayBuffer())
        ctx.check(`${f.ref.name}: download gives the same bytes, nosniff`, down.status === 200 && sha(bytes) === f.ref.sha256 && down.headers.get('x-content-type-options') === 'nosniff')
      }
      const empty = await A.api.files.upload(new Blob([]), { name: 'empty.txt' }).catch(e => e)
      const binary = await A.api.files.upload(new Blob([new Uint8Array([0x4d, 0x5a, 0, 0, 1, 2, 0, 3])]), { name: 'tool.exe' }).catch(e => e)
      ctx.fact('refusals', { empty: `${empty.code} ${empty.status}`, executable: `${binary.code} ${binary.status}` })
      ctx.check('an empty file is refused with file_empty', empty.code === 'file_empty')
      ctx.check('an executable is refused with file_type_unsupported', binary.code === 'file_type_unsupported' && binary.status === 415)
    })

    await step('c1', 'Hand Legan a report request, follow its activity, answer its question', { needs: ['a2', 'b1'], skip: options.quick && 'skipped by --quick' }, async ctx => {
      S.reportIssue = `${S.key}-1`
      S.reportSession = `ses-acc-report-${randomBytes(3).toString('hex')}`
      await A.mutate([{ op: 'put', collection: 'issues', id: S.reportIssue, data: { id: S.reportIssue, title: 'Write the Q1 review report for the owner', description: 'Use the project files. The owner reads it on Monday.', status: 'todo', priority: 'none', project: S.project, team: 'acc', creator: 'me', created: new Date().toISOString().slice(0, 10) } }])
      const message = ask('ask', 'Write a short report for the shop owner that reviews the quarter, using the project source files. Ask me which month to focus on before you write it.')
      const input = { requestId: newRequestId(), sessionId: S.reportSession, issueId: S.reportIssue, projectId: S.project, title: 'Q1 review report', message, agent: 'claude', model: options.model, machineId: S.machineId }
      const run = await A.api.runs.start(input)
      const retry = await A.api.runs.start(input)
      startedRuns.push(run.id)
      ctx.did(`put work item ${S.reportIssue} in the project, then api().runs.start on it with a request that asks for a question first; the same requestId sent twice`)
      ctx.fact('run', { id: run.id, state: run.state, queuedReason: run.queuedReason })
      ctx.check('the same requestId returns the same run', retry.id === run.id)
      const busy = await A.api.runs.start({ ...input, requestId: newRequestId() }).catch(e => e)
      ctx.check('a second live run in the session is refused with session_busy', busy.code === 'session_busy' || TERMINAL.includes((await A.api.runs.get(run.id)).state), busy.code ?? 'the first run had already ended')
      const first = await followUntil(A, run.id, TERMINAL, realMs)
      ctx.fact('first run ended', { state: first.run.state, events: first.events.length, types: [...new Set(first.events.map(e => e.type))], question: first.run.question })
      ctx.check('the run stops at waiting_input with a question', first.run.state === 'waiting_input' && Boolean(first.run.question))
      ctx.check('the computer this run paired took the run', first.run.machineId === S.machineId, first.run.machineId ?? 'no computer')
      ctx.check('events arrive in order with no gap (followRun)', seqOk(first.events) && first.events.length === first.run.lastSeq)
      const call = callsFor(S.reportSession)[0]
      ctx.fact('what the agent had in its task folder at start', call?.filesAtStart?.map(f => `${f.path} (${f.bytes} B)`))
      ctx.check('the three project files were in inputs/ for the agent', S.files.every(f => call?.filesAtStart?.some(x => x.path === `inputs/${f.ref.name}` && x.bytes === f.ref.size)))
      ctx.check('the prompt told the agent the LEGAN_QUESTION convention', call?.mentionsQuestion === true)
      ctx.fact('the prompt names report.md', call?.mentionsReportMd)
      const answered = await A.api.runs.answer(run.id, { requestId: newRequestId(), text: real ? 'Focus on March, and compare it with January and February.' : '[stand-in:report] Focus on March.' })
      startedRuns.push(answered.id)
      ctx.fact('answer run', { id: answered.id, state: answered.state })
      const second = await followUntil(A, answered.id, ['done', 'failed', 'stopped', 'waiting_input', 'lost'], realMs)
      S.reportRun = second.run
      ctx.fact('answer run ended', { state: second.run.state, files: second.run.files.map(f => f.path), events: second.events.length, costUsd: second.run.costUsd, durationMs: second.run.durationMs })
      ctx.check('the answer run is done', second.run.state === 'done', second.run.error ?? second.run.reason ?? second.run.state)
      const calls = callsFor(S.reportSession)
      ctx.check('the answer resumed the same agent session', Boolean(calls[1]?.resume) && calls[1].resume === first.run.agentSessionId, `resume ${calls[1]?.resume ? 'present' : 'missing'}`)
      const types = second.events.map(e => e.type)
      ctx.fact('answer run event types', types.join(' '))
      ctx.check('activity shows real steps (step and stepDone events) before done', types.includes('step') && types.indexOf('done') === types.length - 1)
      await until(async () => (await A.records('activity')).find(r => r.id === `act-${answered.id}`), 'the run comment on the work item', 15_000)
      ctx.check('the done run posted its comment act-<runId> on the work item', true)
      const session = await A.record('agentSessions', S.reportSession)
      ctx.fact('agentSessions record', { runs: session?.data?.runs?.map(r => r.state), activities: session?.data?.activities?.length })
    })

    await step('c2', 'Legan’s result becomes the work item’s document, written from the source files', { needs: ['c1'] }, async ctx => {
      const run = S.reportRun
      ctx.check('the agent wrote report.md at the task folder root', run.files.some(f => f.path === 'report.md'), `files: ${run.files.map(f => f.path).join(', ') || 'none'}`)
      const docId = `doc-${run.id}`
      const doc = await until(async () => (await A.record('documents', docId)) ?? null, `the document ${docId}`, 20_000).catch(() => null)
      const issue = await A.record('issues', S.reportIssue)
      const act = (await A.records('activity')).find(r => r.id === `act-${run.id}-document`)
      ctx.fact('document', doc ? { id: doc.id, rev: doc.rev, title: doc.data.title, blocks: doc.data.body?.length, createdBy: doc.data.createdBy, issue: doc.data.issue, project: doc.data.project } : 'none')
      ctx.fact('documents activity', act ? { id: act.id, version: act.data.version, document: act.data.document } : 'none')
      ctx.check(`the document ${docId} exists and the work item links it`, Boolean(doc) && issue?.data?.document === docId)
      if (!doc) {
        const other = run.files.map(f => f.path)
        ctx.fact('what the agent wrote instead', other)
        return
      }
      S.doc = docId
      const lead = doc.data.body[0]
      const folded = t => String(t ?? '').trim().toLocaleLowerCase()
      ctx.fact('first block', lead ? { type: lead.type, level: lead.level ?? null, sameAsTitle: folded(lead.text) === folded(doc.data.title) } : 'none')
      ctx.check('the body does not open with a level 1 heading that repeats the title', !(lead?.type === 'h' && lead.level === 1 && folded(lead.text) === folded(doc.data.title)))
      const text = doc.data.body.map(b => (b.rows ? b.rows.flat().join(' ') : b.text ?? '')).join('\n')
      const report = run.files.find(f => f.path === 'report.md')
      if (report) writeFileSync(join(outDir, 'report-by-agent.md'), new Uint8Array(await (await A.fetch(A.api.files.downloadUrl(report.fileId))).arrayBuffer()))
      for (const f of FACTS) ctx.check(`the report uses ${f.label}`, !real || f.test(text))
      const versions = await A.api.documents.versions(docId)
      ctx.fact('versions', versions.map(v => `${v.n} ${v.reason} applied=${v.applied}`))
      ctx.check('version 1 is the agent’s', versions.at(-1)?.reason === 'agent' && versions.at(-1)?.by === 'legan')
    })

    if (!S.doc) {
      await step('c3', 'Fallback: make the report document by hand so the document steps can run', { needs: ['a1'] }, async ctx => {
        S.doc = `doc-acc-${randomBytes(3).toString('hex')}`
        S.reportIssue ??= `${S.key}-1`
        if (!(await A.record('issues', S.reportIssue))) await A.mutate([{ op: 'put', collection: 'issues', id: S.reportIssue, data: { id: S.reportIssue, title: 'Write the Q1 review report for the owner', status: 'todo', priority: 'none', project: S.project ?? null, team: 'acc', creator: 'me' } }])
        const body = [{ type: 'h', id: 'h1', text: 'Q1 review', level: 1 }, { type: 'p', id: 'p1', text: 'March was the strongest month.' }, { type: 'p', id: 'p2', text: 'Cold brew sold out on 14 days.' }]
        const [r] = await A.mutate([{ op: 'put', collection: 'documents', id: S.doc, baseRev: 0, data: { id: S.doc, title: 'Q1 review', body, issue: S.reportIssue, project: S.project ?? null, owner: 'me', pinned: false, draft: false } }])
        await A.mutate([{ op: 'patch', collection: 'issues', id: S.reportIssue, data: { document: S.doc } }])
        ctx.did(options.quick ? 'made the report document and its work item through sync (--quick)' : 'c2 made no document, so the script made one through sync to keep testing d1 to d6')
        ctx.check('the fallback document is applied', r.status === 'applied')
      })
    }

    await step('d1', 'Edit the report directly, and a stale save keeps both texts', { needs: ['a1'], skip: !S.doc && 'no report document' }, async ctx => {
      const doc = await A.record('documents', S.doc)
      const body = [...doc.data.body, { type: 'p', id: 'acc-edit-1', text: 'From April the shop opens at 7:00 on weekdays, an hour earlier.' }]
      const saved = await A.api.documents.save(S.doc, { requestId: newRequestId(), baseRev: doc.rev, body })
      ctx.fact('save', { status: saved.status, rev: saved.rev, version: saved.version?.n, reason: saved.version?.reason })
      ctx.check('the save is applied with a new rev', saved.status === 'saved' && saved.rev > doc.rev)
      S.editedVersion = saved.version.n
      S.editedBody = body
      const stale = await A.api.documents.save(S.doc, { requestId: newRequestId(), baseRev: doc.rev, body: [...doc.data.body, { type: 'p', id: 'acc-stale', text: 'Typed in a second tab from the old copy.' }] })
      ctx.fact('stale save', { status: stale.status, rev: stale.rev, version: stale.version?.n, reason: stale.version?.reason, applied: stale.version?.applied })
      ctx.check('the stale save is a conflict kept as a not-applied version', stale.status === 'conflict' && stale.version.reason === 'conflict' && stale.version.applied === false)
      const now = await A.record('documents', S.doc)
      ctx.check('the document still holds the first edit and not the stale one', now.data.body.some(b => b.id === 'acc-edit-1') && !now.data.body.some(b => b.id === 'acc-stale'))
      const kept = await A.api.documents.version(S.doc, stale.version.n)
      ctx.check('the stale text is readable in its version', kept.body.some(b => b.id === 'acc-stale'))
      S.docRev = now.rev
    })

    await step('d2', 'Ask Legan to edit the report', { needs: ['a2', 'd1'], skip: options.quick && 'skipped by --quick' }, async ctx => {
      const session = `ses-acc-doc-${randomBytes(3).toString('hex')}`
      const run = await A.api.documents.ask(S.doc, { requestId: newRequestId(), sessionId: session, message: ask('edit-report', 'Add a short section titled "Next steps" at the end with three bullet points that follow from the report.'), agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      const done = await finishRun(A, ctx, run.id, realMs)
      const finalId = done.run.id
      ctx.fact('run', { id: finalId, state: done.run.state, files: done.run.files.map(f => f.path), costUsd: done.run.costUsd })
      ctx.check('the run is done', done.run.state === 'done', done.run.error ?? done.run.state)
      const call = callsFor(session)[0]
      ctx.check('the agent found report.md in its folder', call?.filesAtStart?.some(f => f.path === 'report.md'))
      const act = await until(async () => (await A.records('activity')).find(r => r.id === `act-${finalId}-document`), 'the documents activity', 20_000)
      ctx.fact('activity', { version: act.data.version, document: act.data.document })
      const versions = await A.api.documents.versions(S.doc)
      const v = versions.find(x => x.run === finalId)
      ctx.fact('versions', versions.map(x => `${x.n} ${x.reason}${x.applied ? '' : ' (not applied)'}`))
      ctx.check('the agent’s edit is applied as an agent version', v?.reason === 'agent' && v.applied)
      const doc = await A.record('documents', S.doc)
      const text = doc.data.body.map(b => b.text ?? '').join('\n')
      const kept = doc.data.body.some(b => /\b7(:00| ?a\.?m\.?)/i.test(b.text ?? '') || (b.rows ?? []).flat().some(c => /\b7(:00| ?a\.?m\.?)/i.test(c)))
      for (const [name, version] of [['d2-report-before-agent.md', versions.find(x => v && x.applied && x.n < v.n)?.n ?? null], ['d2-report-after-agent.md', v?.n ?? null]]) {
        if (!version) continue
        const content = await A.api.documents.version(S.doc, version)
        writeFileSync(join(outDir, name), content.body.map(b => (b.rows ? b.rows.map(r => r.join(' | ')).join('\n') : `${b.type === 'h' ? '#'.repeat(b.level ?? 2) + ' ' : b.type === 'li' ? '- ' : ''}${b.text ?? ''}`)).join('\n\n') + '\n')
      }
      ctx.check('the person’s earlier edit (the 7:00 opening time) is still in the document after the agent’s edit', kept)
      ctx.check('the document now has the requested section', !real || /next steps/i.test(text))
      S.docRev = doc.rev
    })

    await step('d3', 'No silent overwrite: the person edits while Legan works', { needs: ['a2', 'd1'] }, async ctx => {
      const session = `ses-acc-race-${randomBytes(3).toString('hex')}`
      const run = await A.api.documents.ask(S.doc, { requestId: newRequestId(), sessionId: session, message: '[stand-in:edit-report] Add a section.', agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      await until(async () => (await A.api.runs.get(run.id)).state === 'running', 'the run to start', 30_000)
      const doc = await A.record('documents', S.doc)
      const raced = [...doc.data.body, { type: 'p', id: 'acc-race', text: 'The person typed this while Legan worked.' }]
      const saved = await A.api.documents.save(S.doc, { requestId: newRequestId(), baseRev: doc.rev, body: raced })
      ctx.check('the person’s save while the agent works is applied', saved.status === 'saved')
      const done = await followUntil(A, run.id, TERMINAL, 60_000)
      ctx.check('the stand-in run is done', done.run.state === 'done')
      const act = await until(async () => (await A.records('activity')).find(r => r.id === `act-${run.id}-document`), 'the documents activity', 20_000)
      const versions = await A.api.documents.versions(S.doc)
      const v = versions.find(x => x.run === run.id)
      ctx.fact('agent version', v ? { n: v.n, reason: v.reason, applied: v.applied } : 'none')
      ctx.check('Legan’s version is kept as agent_not_applied', v?.reason === 'agent_not_applied' && v.applied === false)
      const after = await A.record('documents', S.doc)
      ctx.check('the document keeps the person’s text and not the agent’s', JSON.stringify(after.data.body.map(b => b.id)) === JSON.stringify(raced.map(b => b.id)) && after.rev === saved.rev)
      ctx.check('the work item comment says it was not applied', /not applied/.test(act.data.text) && act.data.version === v?.n)
      S.docRev = after.rev
    })

    await step('d4', 'Restore a version', { needs: ['d1'] }, async ctx => {
      const restored = await A.api.documents.restore(S.doc, S.editedVersion, { requestId: newRequestId() })
      ctx.fact('restore', { status: restored.status, rev: restored.rev, version: restored.version.n, reason: restored.version.reason, restoredFrom: restored.version.restoredFrom })
      ctx.check('restore answers restored with a restore version', restored.status === 'restored' && restored.version.reason === 'restore' && restored.version.restoredFrom === S.editedVersion)
      const doc = await A.record('documents', S.doc)
      ctx.check('the document body equals the restored version', JSON.stringify(doc.data.body.map(b => b.id)) === JSON.stringify(S.editedBody.map(b => b.id)))
      const versions = await A.api.documents.versions(S.doc)
      ctx.check('the content it replaced is still in the history', versions.length >= 4)
      ctx.fact('versions now', versions.length)
      S.docRev = doc.rev
    })

    await step('d5', 'Export the report as DOCX', { needs: ['d1'] }, async ctx => {
      const file = await saveFile(A, A.api.documents.exportUrl(S.doc), 'report.docx')
      ctx.fact('export', { status: file.status, type: file.type, bytes: file.bytes.byteLength, disposition: file.disposition })
      ctx.check('200 with a DOCX content type', file.status === 200 && file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
      ctx.check('the file is a zip', file.bytes[0] === 0x50 && file.bytes[1] === 0x4b)
      if (local) render('report.docx', ctx)
    })

    await step('d6', 'A new request on the work item, in a new session, updates its document', { needs: ['a2', 'd1'] }, async ctx => {
      const session = `ses-acc-again-${randomBytes(3).toString('hex')}`
      const before = await A.record('documents', S.doc)
      const run = await A.api.runs.start({ requestId: newRequestId(), sessionId: session, issueId: S.reportIssue, message: '[stand-in:edit-report] Add a short section to the report.', agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      ctx.did(`api().runs.start on work item ${S.reportIssue} in a new session, not from the document; a stand-in agent adds a section to report.md`)
      ctx.fact('run inputs', run.inputs.map(i => i.path))
      ctx.check('the run is handed the document as report.md', run.inputs.some(i => i.path === 'report.md'))
      const done = await followUntil(A, run.id, TERMINAL, 60_000)
      ctx.check('the stand-in run is done', done.run.state === 'done')
      const act = await until(async () => (await A.records('activity')).find(r => r.id === `act-${run.id}-document`), 'the documents activity', 20_000).catch(() => null)
      const versions = await A.api.documents.versions(S.doc)
      const v = versions.find(x => x.run === run.id)
      const after = await A.record('documents', S.doc)
      ctx.fact('agent version', v ? { n: v.n, reason: v.reason, applied: v.applied } : 'none')
      ctx.check('the result is a new applied agent version of the same document', v?.reason === 'agent' && v.applied === true && after.rev > before.rev)
      ctx.check('the person’s blocks are all still there', before.data.body.every(b => after.data.body.some(x => x.id === b.id)))
      ctx.check('the work item comment says Legan updated the document', /updated/.test(act?.data?.text ?? '') && act?.data?.document === S.doc)
      S.docRev = after.rev
    })

    await step('e1', 'Ask Legan for a deck that presents the result', { needs: ['a2', 'd1'], skip: options.quick && 'skipped by --quick' }, async ctx => {
      S.deckIssue = `${S.key}-2`
      await A.mutate([{ op: 'put', collection: 'issues', id: S.deckIssue, data: { id: S.deckIssue, title: 'Present the Q1 review to the owner', status: 'todo', priority: 'none', project: S.project, team: 'acc', creator: 'me' } }])
      const run = await A.api.runs.start({ requestId: newRequestId(), sessionId: `ses-acc-deck-${randomBytes(3).toString('hex')}`, issueId: S.deckIssue, projectId: S.project, sources: [S.doc], title: 'Q1 review deck', message: ask('deck', 'Make a slide deck of 4 to 6 slides that presents the Q1 review report to the owner.'), agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      const done = await finishRun(A, ctx, run.id, realMs)
      const finalId = done.run.id
      ctx.fact('run', { id: finalId, state: done.run.state, files: done.run.files.map(f => f.path), costUsd: done.run.costUsd })
      ctx.check('the run is done', done.run.state === 'done', done.run.error ?? done.run.state)
      ctx.check('the agent wrote deck.json at the task folder root', done.run.files.some(f => f.path === 'deck.json'), done.run.files.map(f => f.path).join(', ') || 'no files')
      const deckId = `deck-${finalId}`
      const deck = await until(async () => await A.record('documents', deckId), `the deck ${deckId}`, 20_000).catch(() => null)
      ctx.fact('deck', deck ? { id: deck.id, kind: deck.data.kind, slides: deck.data.slides?.length, layouts: deck.data.slides?.map(s => s.layout) } : 'none')
      const act = (await A.records('activity')).find(r => r.id === `act-${finalId}-document`)
      ctx.fact('documents activity', act ? act.data.text.slice(0, 160) : 'none')
      ctx.check('the deck exists and the work item links it', Boolean(deck) && (await A.record('issues', S.deckIssue))?.data?.document === deckId)
      if (deck) S.deck = deckId
    })

    if (!S.deck) {
      await step('e2', 'Fallback: make a deck by hand so the deck steps can run', { needs: ['a1'] }, async ctx => {
        S.deck = `deck-acc-${randomBytes(3).toString('hex')}`
        const slides = [
          { id: 's1', layout: 'title', title: 'Q1 review', body: 'Acceptance Coffee', notes: '', source: '' },
          { id: 's2', layout: 'chart', title: 'March led the quarter', body: '', notes: 'Say the total.', source: 'sales-q1.csv', chart: { label: 'Revenue', unit: 'million VND', series: [{ label: 'Jan', value: 131.2 }, { label: 'Feb', value: 128.05 }, { label: 'Mar', value: 171.85 }] } },
          { id: 's3', layout: 'action', title: 'Make a second cold brew batch', body: 'It sold out on 14 days in March.', notes: '', source: 'customer-notes.md' },
        ]
        const [r] = await A.mutate([{ op: 'put', collection: 'documents', id: S.deck, baseRev: 0, data: { id: S.deck, kind: 'deck', title: 'Q1 review', autoTitle: false, slides, body: [], owner: 'me', pinned: false, draft: false, project: S.project ?? null } }])
        ctx.did(options.quick ? 'made a deck through sync (--quick)' : 'e1 made no deck, so the script made one through sync to keep testing e3 to e6')
        ctx.check('the deck is applied', r.status === 'applied')
      })
    }

    await step('e3', 'Edit the deck’s content and layout', { needs: ['a1'], skip: !S.deck && 'no deck' }, async ctx => {
      const deck = await A.record('documents', S.deck)
      const slides = structuredClone(deck.data.slides)
      slides[0].title = `${slides[0].title} (edited)`
      const target = slides.findIndex((s, i) => i > 0 && s.layout !== 'section')
      if (target > 0) {
        const { chart, columns, table, ...rest } = slides[target]
        slides[target] = { ...rest, layout: 'section', body: rest.body || '' }
      }
      const saved = await A.api.documents.save(S.deck, { requestId: newRequestId(), baseRev: deck.rev, slides })
      ctx.fact('save', { status: saved.status, rev: saved.rev, version: saved.version.n, layouts: slides.map(s => s.layout) })
      ctx.check('the edit is saved', saved.status === 'saved')
      const wrong = await A.api.documents.save(S.deck, { requestId: newRequestId(), baseRev: saved.rev, slides: [{ id: 'x', layout: 'chart', title: 'No chart', body: '', notes: '', source: '' }] }).catch(e => e)
      ctx.check('a chart slide without a chart is refused with invalid_content', wrong.code === 'invalid_content', wrong.code)
      S.deckRev = saved.rev
    })

    await step('e4', 'Ask Legan to edit the deck', { needs: ['a2', 'e3'], skip: options.quick && 'skipped by --quick' }, async ctx => {
      const session = `ses-acc-deckedit-${randomBytes(3).toString('hex')}`
      const run = await A.api.documents.ask(S.deck, { requestId: newRequestId(), sessionId: session, message: ask('deck-edit', 'Add one last slide titled "Next steps" with three short points in its body.'), agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      const done = await finishRun(A, ctx, run.id, realMs)
      const finalId = done.run.id
      ctx.fact('run', { id: finalId, state: done.run.state, files: done.run.files.map(f => f.path), costUsd: done.run.costUsd })
      ctx.check('the run is done', done.run.state === 'done', done.run.error ?? done.run.state)
      ctx.check('the agent found deck.json in its folder', callsFor(session)[0]?.filesAtStart?.some(f => f.path === 'deck.json'))
      await until(async () => (await A.records('activity')).find(r => r.id === `act-${finalId}-document`) || (await A.api.documents.versions(S.deck)).find(v => v.run === finalId), 'the deck result', 20_000)
      const v = (await A.api.documents.versions(S.deck)).find(x => x.run === finalId)
      ctx.fact('agent version', v ? { n: v.n, reason: v.reason, applied: v.applied } : 'none')
      ctx.check('the agent’s deck is applied', v?.reason === 'agent' && v.applied)
      const deck = await A.record('documents', S.deck)
      ctx.fact('slides now', deck.data.slides.map(s => s.layout))
      ctx.check('the person’s title edit survived', deck.data.slides.some(s => s.title.includes('(edited)')))
      ctx.check('a “Next steps” slide was added', !real || deck.data.slides.some(s => /next steps/i.test(s.title)))
    })

    await step('e5', 'Save a version of the deck', { needs: ['e3'] }, async ctx => {
      const deck = await A.record('documents', S.deck)
      const before = await A.api.documents.versions(S.deck)
      const slides = deck.data.slides.map((s, i) => (i === 0 ? { ...s, notes: 'Open with the March number.' } : s))
      const saved = await A.api.documents.save(S.deck, { requestId: newRequestId(), baseRev: deck.rev, slides, newVersion: true })
      const again = await A.api.documents.save(S.deck, { requestId: newRequestId(), baseRev: saved.rev, slides, newVersion: true })
      const auto = await A.api.documents.save(S.deck, { requestId: newRequestId(), baseRev: again.rev, slides: slides.map((s, i) => (i === 0 ? { ...s, notes: 'Open with the March number, then the target.' } : s)) })
      const after = await A.api.documents.versions(S.deck)
      ctx.did('Save version twice within a minute with the same slides (newVersion: true), then an ordinary save with a change')
      ctx.fact('versions', { before: before.length, after: after.length, clicked: [saved.version.n, again.version.n], ordinary: auto.version.n })
      ctx.check('Save version gives a saved version', saved.status === 'saved' && saved.version.reason === 'saved' && saved.version.n === before.length + 1)
      ctx.check('Save version again with nothing new answers that same version', again.status === 'saved' && again.version.n === saved.version.n)
      ctx.check('the ordinary save after it adds a version instead of changing the one the person saved', auto.version.n === saved.version.n + 1)
      const content = await A.api.documents.version(S.deck, saved.version.n)
      ctx.check('the version holds the saved slides', content.slides?.[0]?.notes === 'Open with the March number.')
      S.deckVersion = saved.version.n
    })

    await step('e6', 'Export the deck as PPTX', { needs: ['e3'] }, async ctx => {
      const file = await saveFile(A, A.api.documents.exportUrl(S.deck), 'deck.pptx')
      ctx.fact('export', { status: file.status, type: file.type, bytes: file.bytes.byteLength, disposition: file.disposition })
      ctx.check('200 with a PPTX content type', file.status === 200 && file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation')
      ctx.check('the file is a zip', file.bytes[0] === 0x50 && file.bytes[1] === 0x4b)
      if (local) render('deck.pptx', ctx)
    })

    await step('f1', 'Channel settings: email and Telegram are on', { needs: ['a1'] }, async ctx => {
      const state = await A.api.channels.state()
      ctx.fact('channels', { email: state.email.available, telegram: state.telegram.available, senders: state.email.senders?.map(x => x.status), bot: state.telegram.bot?.username ?? null })
      ctx.check('email is available', state.email.available === true)
      ctx.check(local ? 'Telegram is available, with no bot connected yet' : 'Telegram is available', state.telegram.available === true && (!local || state.telegram.bot === null))
      ctx.check('the sign-in address is an allowed sender from the start', state.email.senders?.some(x => x.address === S.email.toLowerCase() && x.status === 'allowed'))
      S.channels = state
    })

    const inbound = !local ? 'live mode cannot sign inbound email or post Telegram updates: the secrets stay on the server' : null

    await step('f2', 'Email: a new request makes a work item and the result returns by email', { needs: ['a2', 'f1'], skip: inbound }, async ctx => {
      const issuesBefore = (await A.records('issues')).length
      const messageId = `<acc.${randomBytes(6).toString('hex')}@acceptance-shop.vn>`
      const raw = eml({
        from: S.email, to: 'task@in.legan.app', subject: 'Weekly sales summary for the owner', messageId,
        text: ask('report', 'Hi Legan,\n\nPlease write a one-page summary report of the attached sales figures for the shop owner.\n\nThanks'),
        attachment: { name: 'sales-q1.csv', type: 'text/csv', bytes: new TextEncoder().encode(SALES_CSV) },
      })
      writeFileSync(join(work, 'request.eml'), raw)
      const res = await signedEmail(site, raw, { from: S.email, to: 'task@in.legan.app' })
      const body = await res.json()
      ctx.did('POST /api/channels/email/inbound with a raw .eml carrying Cloudflare’s Authentication-Results (dmarc=pass), signed with HMAC-SHA256 as the Worker signs it')
      ctx.fact('inbound', { status: res.status, stored: !body.duplicate, state: body.status, reason: body.reason })
      ctx.check('the server stores it as accepted (202)', res.status === 202 && body.status === 'accepted')
      const issue = await until(async () => (await A.records('issues')).find(r => r.data.source?.kind === 'email' && !S.emailIssue), 'the work item from the email', 30_000)
      S.emailIssue = issue.id
      S.emailRaw = raw
      ctx.fact('work item', { id: issue.id, status: issue.data.status, title: issue.data.title, source: issue.data.source?.kind })
      ctx.check('one new work item in Triage', issue.data.status === 'triage' && (await A.records('issues')).length === issuesBefore + 1)
      const created = (await A.records('activity')).find(r => r.data.issue === issue.id && r.data.kind === 'event')
      ctx.check('its activity says it came from an email and links the attachment', /email/.test(created?.data?.text ?? '') && created?.data?.attach?.[0]?.name === 'sales-q1.csv')
      const run = await until(async () => (await A.records('agentRuns')).find(r => r.data.issue === issue.id), 'the run for the email', 30_000)
      startedRuns.push(run.id)
      S.emailRun = run.id
      const done = await followUntil(A, run.id, TERMINAL, realMs)
      ctx.fact('run', { id: run.id, state: done.run.state, model: done.run.model, files: done.run.files.map(f => f.path), inputs: done.run.inputs.map(i => i.path) })
      const call = callsFor(done.run.sessionId.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40))[0]
      ctx.check('the agent was started with the model from settings/computer', call?.model === options.model, call?.model ?? 'no agent call found')
      ctx.check('the run had the attachment as an input', done.run.inputs.some(i => i.path === 'inputs/sales-q1.csv'))
      ctx.check('the run is done', done.run.state === 'done', done.run.error ?? done.run.state)
      const reply = await until(() => mail.to(S.email).find(m => m.key === `channels:reply:${run.id}`), 'the reply email', 120_000)
      S.emailReply = reply.body
      const atts = (reply.body.attachments ?? []).map(a => ({ name: a.filename, bytes: Buffer.from(a.content ?? '', 'base64').byteLength }))
      ctx.fact('reply email', { subject: reply.body.subject, inReplyTo: reply.body.headers?.['In-Reply-To'] === messageId, replyTo: Boolean(reply.body.reply_to ?? reply.body.replyTo), attachments: atts })
      ctx.check('the reply threads on the request (Re: subject, In-Reply-To)', reply.body.subject === 'Re: Weekly sales summary for the owner' && reply.body.headers?.['In-Reply-To'] === messageId)
      ctx.check('the reply carries the Word export, not report.md', atts.some(a => a.name.endsWith('.docx')) && !atts.some(a => a.name === 'report.md'), atts.map(a => a.name).join(', '))
      for (const a of reply.body.attachments ?? []) if (a.filename.endsWith('.docx')) writeFileSync(join(outDir, `email-reply-${a.filename.replace(/[^\w.-]/g, '_')}`), Buffer.from(a.content, 'base64'))
      ctx.check('exactly one reply for the run', mail.to(S.email).filter(m => m.key === `channels:reply:${run.id}`).length === 1)
    })

    await step('f3', 'Email: the same message again creates nothing', { needs: ['f2'] }, async ctx => {
      const issues = (await A.records('issues')).length
      const runs = (await A.records('agentRuns')).length
      const res = await signedEmail(site, S.emailRaw, { from: S.email, to: 'task@in.legan.app' })
      const body = await res.json()
      await sleep(3000)
      ctx.fact('repeat', { status: res.status, duplicate: body.duplicate })
      ctx.check('the repeat answers 200 duplicate', res.status === 200 && body.duplicate === true)
      ctx.check('no new work item and no new run', (await A.records('issues')).length === issues && (await A.records('agentRuns')).length === runs)
    })

    await step('f4', 'Email: a follow-up continues the same work item and history', { needs: ['f2'] }, async ctx => {
      const sent = S.emailReply
      const to = sent.reply_to ?? sent.replyTo
      const toAddress = Array.isArray(to) ? to[0] : to
      const raw = eml({ from: S.email, to: toAddress, subject: 'Re: Weekly sales summary for the owner', messageId: `<acc.${randomBytes(6).toString('hex')}@acceptance-shop.vn>`, inReplyTo: sent.headers['Message-ID'], text: '[stand-in:answer] Thanks. Please keep the same format next week.\n\nOn Monday Legan wrote:\n> the earlier reply' })
      const issues = (await A.records('issues')).length
      const res = await signedEmail(site, raw, { from: S.email, to: toAddress })
      ctx.check('accepted', res.status === 202)
      const run = await until(async () => (await A.records('agentRuns')).find(r => r.data.issue === S.emailIssue && r.id !== S.emailRun), 'the follow-up run', 30_000)
      startedRuns.push(run.id)
      const first = await A.api.runs.get(S.emailRun)
      const second = await followUntil(A, run.id, TERMINAL, 60_000)
      ctx.fact('follow-up', { run: run.id, state: second.run.state, sameSession: second.run.sessionId === first.sessionId, message: `${second.run.message.length} characters` })
      ctx.check('no new work item', (await A.records('issues')).length === issues)
      ctx.check('the follow-up runs in the same session, resuming the agent', second.run.sessionId === first.sessionId)
      ctx.check('the quoted text was cut from the message', !second.run.message.includes('the earlier reply'))
      const comment = (await A.records('activity')).find(r => r.data.issue === S.emailIssue && r.data.kind === 'comment' && r.data.source?.kind === 'email')
      ctx.check('the follow-up is a comment on the work item', Boolean(comment))
      const reply = await until(() => mail.to(S.email).find(m => m.key === `channels:reply:${run.id}`), 'the follow-up reply', 90_000)
      ctx.check('the result returns by email on the same thread', reply.body.subject.startsWith('Re: ') && (reply.body.headers?.References ?? '').includes(sent.headers['Message-ID']))
    })

    await step('f5', 'Telegram: connect the person’s own bot, link the chat, a bare /new then a request makes a work item, the result returns on Telegram', { needs: ['a2', 'f1'], skip: inbound }, async ctx => {
      const bot = await A.api.channels.connectTelegram(SECRETS.botToken)
      const url = bot.startUrl ?? ''
      const code = new URL(url || 'https://t.me/x').searchParams.get('start')
      ctx.did('POST /api/channels/telegram/bot with the bot token, as the settings screen sends it')
      const pointed = telegram.calls.find(c => c.method === 'setWebhook')
      ctx.fact('connect', { username: bot.username, linked: bot.linked, webhook: pointed ? new URL(pointed.body.url).pathname.replace(/[^/]+$/, '<hook>') : null, allowed: pointed?.body.allowed_updates })
      ctx.check('getMe then setWebhook to a per-bot address on the site', telegram.calls.some(c => c.method === 'getMe') && pointed?.body.url.startsWith(`${origin}/api/channels/telegram/hook/`))
      ctx.check('the Start link opens the person’s bot with a start code', url.startsWith(`https://t.me/${SECRETS.botName}?start=`) && Boolean(code))
      S.tgUser = 700_000_000 + Math.floor(Math.random() * 1_000_000)
      let update = 880_000 + Math.floor(Math.random() * 10_000)
      S.tgNext = () => ++update
      const msg = (text, extra = {}) => ({ update_id: S.tgNext(), message: { message_id: update, date: Math.floor(Date.now() / 1000), from: { id: S.tgUser, is_bot: false, first_name: 'Owner', username: 'acc_owner' }, chat: { id: S.tgUser, type: 'private' }, text, ...extra } })
      S.tgMsg = msg
      const linked = await telegramUpdate(site, telegram, msg(`/start ${code}`))
      ctx.check('the /start update is taken', linked.status === 200)
      const state = await until(async () => {
        const s = await A.api.channels.state()
        return s.telegram?.bot?.linked ? s : null
      }, 'Telegram to show linked', 15_000).catch(() => null)
      ctx.fact('telegram state', state ? { linked: true, username: state.telegram.bot.linked.username, startUrl: state.telegram.bot.startUrl } : 'not linked')
      ctx.check('channel state shows Telegram linked', Boolean(state))
      const callsBefore = telegram.calls.length
      const issuesBefore = (await A.records('issues')).map(r => r.id)
      const bare = await telegramUpdate(site, telegram, msg('/new'))
      const bareBody = await bare.json()
      const armedText = 'Send your request in the next message and Legan starts a new task.'
      await until(() => telegram.calls.slice(callsBefore).some(c => c.body.text === armedText), 'the answer to a bare /new', 15_000).catch(() => null)
      const armed = telegram.calls.slice(callsBefore).filter(c => c.method === 'sendMessage' && c.body.chat_id === S.tgUser && c.body.text === armedText)
      ctx.did('sent a bare /new, then the request as the next message')
      ctx.fact('bare /new', { status: bare.status, state: bareBody.status, reason: bareBody.reason, answers: armed.length })
      ctx.check('a bare /new makes no work item and the bot answers once', bareBody.reason === 'armed' && armed.length === 1 && (await A.records('issues')).length === issuesBefore.length)
      const request = msg('[stand-in:report] Please draft a short note for the staff about the March promotion results.')
      S.tgRequest = request
      const res = await telegramUpdate(site, telegram, request)
      ctx.check('the request update is taken', res.status === 200)
      const issue = await until(async () => (await A.records('issues')).find(r => r.data.source?.kind === 'telegram' && !issuesBefore.includes(r.id)), 'the work item from Telegram', 30_000)
      S.tgIssue = issue.id
      ctx.fact('work item', { id: issue.id, status: issue.data.status, source: issue.data.source?.kind })
      const run = await until(async () => (await A.records('agentRuns')).find(r => r.data.issue === issue.id), 'the Telegram run', 30_000)
      startedRuns.push(run.id)
      S.tgRun = run.id
      const done = await followUntil(A, run.id, TERMINAL, 60_000)
      ctx.check('the run is done', done.run.state === 'done')
      await until(() => telegram.calls.slice(callsBefore).some(c => c.method === 'sendDocument'), 'the result file on Telegram', 90_000).catch(() => null)
      const calls = telegram.calls.slice(callsBefore).filter(c => c.body.chat_id === S.tgUser)
      ctx.fact('Telegram API calls to the chat', calls.map(c => `${c.method}${c.body.filename ? ` ${c.body.filename} (${c.body.bytes} B)` : ''}`))
      ctx.check('an acknowledgement and a result message went to the same chat', calls.filter(c => c.method === 'sendMessage').length >= 2)
      ctx.check('the result file is the Word export', calls.some(c => c.method === 'sendDocument' && c.body.filename.endsWith('.docx')), calls.filter(c => c.method === 'sendDocument').map(c => c.body.filename).join(', ') || 'no file sent')
      S.tgResultMessage = calls.filter(c => c.method === 'sendMessage').at(-1)?.result?.message_id
    })

    await step('f6', 'Telegram: the same update again creates nothing', { needs: ['f5'] }, async ctx => {
      const issues = (await A.records('issues')).length
      const runs = (await A.records('agentRuns')).length
      const res = await telegramUpdate(site, telegram, S.tgRequest)
      const body = await res.json()
      await sleep(3000)
      ctx.fact('repeat', { status: res.status, duplicate: body.duplicate })
      ctx.check('the repeat answers 200 duplicate', res.status === 200 && body.duplicate === true)
      ctx.check('no new work item and no new run', (await A.records('issues')).length === issues && (await A.records('agentRuns')).length === runs)
    })

    await step('f7', 'Telegram: a reply continues the same work item', { needs: ['f5'] }, async ctx => {
      const callsBefore = telegram.calls.length
      const issues = (await A.records('issues')).length
      const res = await telegramUpdate(site, telegram, S.tgMsg('[stand-in:answer] Make it two sentences shorter.', { reply_to_message: { message_id: S.tgResultMessage, date: Math.floor(Date.now() / 1000), chat: { id: S.tgUser, type: 'private' }, from: { id: 7, is_bot: true, first_name: 'Legan' } } }))
      ctx.check('taken', res.status === 200)
      const run = await until(async () => (await A.records('agentRuns')).find(r => r.data.issue === S.tgIssue && r.id !== S.tgRun), 'the follow-up run', 30_000)
      startedRuns.push(run.id)
      const done = await followUntil(A, run.id, TERMINAL, 60_000)
      const first = await A.api.runs.get(S.tgRun)
      ctx.check('no new work item; same session', (await A.records('issues')).length === issues && done.run.sessionId === first.sessionId)
      await until(() => telegram.calls.slice(callsBefore).filter(c => c.method === 'sendMessage' && c.body.chat_id === S.tgUser).length >= 2, 'the follow-up result on Telegram', 60_000).catch(() => null)
      const calls = telegram.calls.slice(callsBefore).filter(c => c.body.chat_id === S.tgUser)
      ctx.fact('Telegram API calls', calls.map(c => c.method))
      ctx.check('the result returns to the same chat', calls.some(c => c.method === 'sendMessage'))
    })

    await step('g1', 'Stop a run: stopping until the computer confirms, then stopped', { needs: ['a2'] }, async ctx => {
      S.stopIssue = `${S.key}-3`
      await A.mutate([{ op: 'put', collection: 'issues', id: S.stopIssue, data: { id: S.stopIssue, title: 'A long job to stop', status: 'todo', project: S.project ?? null, team: 'acc' } }])
      S.stopSession = `ses-acc-stop-${randomBytes(3).toString('hex')}`
      const run = await A.api.runs.start({ requestId: newRequestId(), sessionId: S.stopSession, issueId: S.stopIssue, message: '[stand-in:wait-once] Work until stopped.', agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      await until(async () => (await A.api.runs.events(run.id, 0)).events.length >= 2, 'the run to start', 30_000)
      const pid = callsFor(S.stopSession)[0]?.pid
      const stopping = await A.api.runs.stop(run.id)
      ctx.fact('stop answer', { state: stopping.state, stopRequested: stopping.stopRequested })
      ctx.check('the stop answer says stopping, not stopped', stopping.state === 'stopping')
      const done = await followUntil(A, run.id, ['stopped', 'done', 'failed', 'lost'], 30_000)
      ctx.check('the record says stopped after the runner’s stopped event', done.run.state === 'stopped' && done.events.at(-1)?.type === 'stopped')
      let alive = true
      try {
        process.kill(pid, 0)
      } catch {
        alive = false
      }
      ctx.check('the agent process is gone', !alive)
      const act = (await A.records('activity')).find(r => r.id === `act-${run.id}`)
      ctx.check('a stopped run posts no result comment', !act)
      S.stopRun = run.id
    })

    await step('g2', 'Run it again', { needs: ['g1'] }, async ctx => {
      const again = await A.api.runs.rerun(S.stopRun, { requestId: newRequestId() })
      startedRuns.push(again.id)
      const done = await followUntil(A, again.id, TERMINAL, 60_000)
      ctx.fact('rerun', { id: again.id, state: done.run.state, newId: again.id !== S.stopRun, sameSession: done.run.sessionId === S.stopSession })
      ctx.check('Run again makes a new run in the same session that finishes', again.id !== S.stopRun && done.run.state === 'done' && done.run.sessionId === S.stopSession)
      const superseded = await A.api.runs.rerun(S.stopRun, { requestId: newRequestId() }).catch(e => e)
      ctx.check('rerunning the old run again is refused as run_superseded', superseded.code === 'run_superseded', superseded.code)
    })

    await step('g3', 'Server restart in the middle of a run', { needs: ['a2'], skip: !local && 'live mode cannot restart the deployed server' }, async ctx => {
      const session = `ses-acc-restart-${randomBytes(3).toString('hex')}`
      const run = await A.api.runs.start({ requestId: newRequestId(), sessionId: session, message: '[stand-in:slow] Work for nine seconds.', agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      await until(async () => (await A.api.runs.events(run.id, 0)).events.length >= 3, 'the run to be under way', 30_000)
      let t = Date.now()
      const code = await server.stop('SIGTERM')
      const stopMs = Date.now() - t
      ctx.did('SIGTERM to the server while the run worked, 3 seconds down, then the same command again on the same port and database')
      await sleep(3000)
      t = Date.now()
      await server.start()
      const startMs = Date.now() - t
      t = Date.now()
      const done = await followUntil(A, run.id, TERMINAL, 90_000)
      ctx.fact('server', { exitCode: code, stopSeconds: +(stopMs / 1000).toFixed(1), startSeconds: +(startMs / 1000).toFixed(1), runFinishedSecondsAfterStart: +((Date.now() - t) / 1000).toFixed(1) })
      ctx.check('the server stopped within its 25-second drain', stopMs < 25_000, `${stopMs} ms`)
      ctx.fact('run', { state: done.run.state, events: done.events.length, files: done.run.files.map(f => f.path), lostWhile: done.run.lostWhile })
      ctx.check('the run finished done after the restart', done.run.state === 'done')
      ctx.check('every event arrived once, in order', seqOk(done.events) && new Set(done.events.map(e => e.seq)).size === done.events.length)
      ctx.check('the agent ran once', callsFor(session).length === 1)
      ctx.check('the result file arrived', done.run.files.some(f => f.path === 'result.md'))
    })

    await step('g4', 'The runner killed mid-run: lost, nothing reruns by itself, then Run again', { needs: ['a2'] }, async ctx => {
      const session = `ses-acc-kill-${randomBytes(3).toString('hex')}`
      const run = await A.api.runs.start({ requestId: newRequestId(), sessionId: session, message: '[stand-in:wait-once] Work until the computer dies.', agent: 'claude', model: options.model, machineId: S.machineId })
      startedRuns.push(run.id)
      await until(async () => (await A.api.runs.events(run.id, 0)).events.length >= 2, 'the run to start', 30_000)
      const pid = callsFor(session)[0]?.pid
      S.runner.child.kill('SIGKILL')
      try {
        process.kill(pid, 'SIGKILL')
      } catch {}
      ctx.did('SIGKILL to the runner and its agent, as when a laptop dies')
      const t0 = Date.now()
      const lost = await until(async () => {
        const r = await A.api.runs.get(run.id)
        return r.state === 'lost' ? r : null
      }, 'the run to be lost', 100_000, 1000)
      ctx.fact('lost', { afterSeconds: Math.round((Date.now() - t0) / 1000), lostWhile: lost.lostWhile })
      ctx.check('the run is lost, while running', lost.state === 'lost' && lost.lostWhile === 'running')
      const computer = await until(async () => (await A.records('computers')).find(c => c.id === S.machineId && c.data.status === 'offline'), 'the computer to show offline', 60_000).catch(() => null)
      ctx.check('the computer shows offline', Boolean(computer))
      await sleep(5000)
      const session2 = await A.record('agentSessions', session)
      ctx.check('nothing reran by itself', (session2?.data?.runs?.length ?? 0) === 1 && callsFor(session).length === 1)
      S.runner = runnerCli(['start'])
      const after = await followUntil(A, run.id, ['failed', 'done', 'stopped'], 60_000)
      ctx.fact('after the runner came back', { state: after.run.state, reason: after.run.reason })
      ctx.check('the restarted runner reports it as failed with runner_restarted, never reruns it', after.run.state === 'failed' && after.run.reason === 'runner_restarted' && callsFor(session).length === 1)
      const again = await A.api.runs.rerun(run.id, { requestId: newRequestId() })
      startedRuns.push(again.id)
      const done = await followUntil(A, again.id, TERMINAL, 60_000)
      ctx.check('Run again by the person finishes', done.run.state === 'done')
    })

    await step('g5', 'Disconnect the computer: states, kept data, how to continue', { needs: ['a2'] }, async ctx => {
      const before = await A.snapshot()
      await A.api.machines.remove(S.machineId)
      const exit = await Promise.race([S.runner.exited, sleep(30_000).then(() => 'still running')])
      ctx.fact('runner after revoke', { exit })
      ctx.check('the runner stops with exit 2 (revoked)', exit === 2)
      ctx.check('the computers record is gone', !(await A.record('computers', S.machineId)))
      const repeat = await A.json('DELETE', `/machines/${S.machineId}`, {})
      ctx.check('removing it again answers 204', repeat.status === 204)
      const others = (await A.api.machines.list()).filter(c => c.status === 'online')
      ctx.check('no other computer on the account is online to take a run with no chosen computer', others.length === 0, nameComputers(others))
      if (others.length) return
      const queued = await A.api.runs.start({ requestId: newRequestId(), sessionId: `ses-acc-queued-${randomBytes(3).toString('hex')}`, message: '[stand-in:answer] Run when a computer is back.', agent: 'claude', model: options.model })
      startedRuns.push(queued.id)
      await sleep(1500)
      const waiting = await A.api.runs.get(queued.id)
      ctx.fact('a run with no computer', { state: waiting.state, queuedCause: waiting.queuedCause, queuedReason: waiting.queuedReason })
      ctx.check('it stays queued with a sentence that says what to do', waiting.state === 'queued' && Boolean(waiting.queuedReason))
      const after = await A.snapshot()
      const kept = c => [before.records.filter(r => r.collection === c).length, after.records.filter(r => r.collection === c).length]
      ctx.fact('records before and after', Object.fromEntries(['issues', 'documents', 'documentVersions', 'agentRuns', 'activity', 'agentSessions', 'projects'].map(c => [c, kept(c).join(' -> ')])))
      ctx.check('work items, documents, versions, runs and activity are kept', ['issues', 'documents', 'documentVersions', 'activity', 'projects'].every(c => kept(c)[1] >= kept(c)[0]))
      const pairing = await A.api.machines.pairingCode()
      const pair = await pairRunner(pairing.code)
      ctx.check('pairing again works', pair.exit === 0 && Boolean(pair.id))
      if (!pair.id) return
      S.machineId = pair.id
      S.runner = runnerCli(['start'])
      const done = await followUntil(A, queued.id, TERMINAL, 60_000)
      ctx.fact('the waiting run was taken by', done.run.machineId === S.machineId ? 'the computer this run paired again' : done.run.machineId)
      ctx.check('the waiting run is taken by the computer once it is back', done.run.state === 'done' && done.run.machineId === S.machineId)
    })

    await step('i1', 'Another account sees nothing', { needs: ['a1'] }, async ctx => {
      if (local) {
        B = browser(site, origin)
        const email = `other-${randomBytes(4).toString('hex')}@acceptance-other.vn`
        await B.json('POST', '/auth/start', { email })
        const code = await until(() => mail.to(email).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).find(Boolean), 'the second sign-in mail', 15_000)
        await B.json('POST', '/auth/verify', { email, code })
      } else if (options.secondCookieFile) {
        B = browser(site, origin, readCookie(options.secondCookieFile))
      } else {
        throw new Error('live mode needs --second-cookie-file for this step')
      }
      const snap = await B.snapshot()
      const firstIds = (await A.snapshot()).records.map(r => `${r.collection}/${r.id}`)
      const made = new Set(firstIds.filter(key => !S.startIds.has(key)))
      const all = new Set(firstIds)
      const shared = snap.records.filter(r => all.has(`${r.collection}/${r.id}`))
      const outside = shared.filter(r => !STARTER_COLLECTIONS.has(r.collection))
      ctx.fact('records of the first account', { all: all.size, madeInThisRun: made.size })
      ctx.fact('ids both accounts hold', { starter: shared.length - outside.length, other: outside.map(r => `${r.collection}/${r.id}`).slice(0, 10) })
      ctx.check('the two accounts share no id outside the starter collections', outside.length === 0)
      ctx.check('the second account’s snapshot holds none of the records this run made', made.size > 0 && !snap.records.some(r => made.has(`${r.collection}/${r.id}`) && !STORE_COLLECTIONS.has(r.collection)))
      const tries = []
      const tryIt = async (label, method, path, body) => {
        const r = await B.json(method, path, body)
        tries.push([label, r.status])
      }
      for (const id of startedRuns) {
        await tryIt('run', 'GET', `/runs/${id}`)
        await tryIt('run events', 'GET', `/runs/${id}/events?after=0`)
        await tryIt('stop', 'POST', `/runs/${id}/stop`, {})
        await tryIt('answer', 'POST', `/runs/${id}/answer`, { requestId: newRequestId(), text: 'x' })
        await tryIt('rerun', 'POST', `/runs/${id}/rerun`, { requestId: newRequestId() })
      }
      for (const f of S.files ?? []) {
        await tryIt('file', 'GET', `/files/${f.ref.id}`)
        await tryIt('file text', 'GET', `/files/${f.ref.id}/text`)
      }
      for (const d of [S.doc, S.deck].filter(Boolean)) {
        await tryIt('versions', 'GET', `/documents/${d}/versions`)
        await tryIt('version 1', 'GET', `/documents/${d}/versions/1`)
        await tryIt('export', 'GET', `/documents/${d}/export`)
        await tryIt('save', 'POST', `/documents/${d}/save`, { requestId: newRequestId(), baseRev: 1, body: [] })
        await tryIt('restore', 'POST', `/documents/${d}/versions/1/restore`, { requestId: newRequestId() })
        await tryIt('ask', 'POST', `/documents/${d}/ask`, { requestId: newRequestId(), sessionId: 'ses-b', message: 'x', agent: 'claude' })
      }
      if (S.machineId) await tryIt('remove computer', 'DELETE', `/machines/${S.machineId}`, {})
      const counts = tries.reduce((m, [, s]) => ({ ...m, [s]: (m[s] ?? 0) + 1 }), {})
      ctx.fact('requests with the first account’s ids', { total: tries.length, byStatus: counts })
      ctx.check('every one answers 404', tries.length > 0 && tries.every(([, s]) => s === 404), tries.filter(([, s]) => s !== 404).map(([l, s]) => `${l} ${s}`).join(', '))
      const patch = await B.mutate([{ op: 'patch', collection: 'issues', id: S.reportIssue ?? `${S.key}-1`, data: { title: 'taken over' } }])
      ctx.check('a sync patch of the first account’s work item id is refused as not_found', patch[0].status === 'refused' && patch[0].reason === 'not_found', patch[0].status)
      const mine = await A.record('issues', S.reportIssue ?? `${S.key}-1`)
      ctx.check('the first account’s work item is unchanged', !mine || mine.data.title !== 'taken over')
      if (S.machineId) ctx.check('the first account’s computer is still there', Boolean(await A.record('computers', S.machineId)))
    })

    await step('h1', 'Close and reopen the app: everything is there and work goes on', { needs: ['a1'] }, async ctx => {
      const reopened = browser(site, origin, A.jar.cookie)
      const session = await reopened.json('GET', '/auth/session')
      ctx.check('the session still works', session.status === 200)
      const snap = await reopened.snapshot()
      const by = c => snap.records.filter(r => r.collection === c && !r.deleted)
      ctx.fact('records in a fresh snapshot', Object.fromEntries(['projects', 'issues', 'activity', 'documents', 'documentVersions', 'agentSessions', 'agentRuns', 'computers', 'settings'].map(c => [c, by(c).length])))
      const runsNow = by('agentRuns')
      ctx.fact('run states', runsNow.reduce((m, r) => ({ ...m, [r.data.state]: (m[r.data.state] ?? 0) + 1 }), {}))
      ctx.check('no run is left running or stopping', runsNow.every(r => !['running', 'stopping'].includes(r.data.state)))
      if (S.reportIssue) ctx.check('the work item is there with its document', by('issues').some(r => r.id === S.reportIssue && r.data.document === S.doc))
      for (const d of [S.doc, S.deck].filter(Boolean)) {
        const rec = by('documents').find(r => r.id === d)
        const summaries = by('documentVersions').filter(r => r.data.document === d)
        const routes = await reopened.api.documents.versions(d)
        ctx.check(`${d}: the document is there and its documentVersions match the versions route (${routes.length})`, Boolean(rec) && summaries.length === routes.length)
        const oldest = await reopened.api.documents.version(d, 1)
        ctx.check(`${d}: version 1 opens with its content`, Array.isArray(oldest.body) || Array.isArray(oldest.slides))
      }
      if (S.doc) {
        const rec = by('documents').find(r => r.id === S.doc)
        const saved = await reopened.api.documents.save(S.doc, { requestId: newRequestId(), baseRev: rec.rev, body: [...rec.data.body, { type: 'p', id: 'acc-after-reopen', text: 'Written after reopening.' }] })
        ctx.check('editing after reopening saves', saved.status === 'saved')
      }
      const stream = await reopened.fetch(`/api/sync/stream?after=${snap.seq}`, { signal: AbortSignal.timeout(4000) }).catch(e => e)
      if (stream instanceof Response) {
        const reader = stream.body.getReader()
        let text = ''
        for (const end = Date.now() + 3000; Date.now() < end && !text.includes('event: ready');) {
          const chunk = await Promise.race([reader.read(), sleep(500).then(() => ({ value: null }))])
          if (chunk.done) break
          if (chunk.value) text += new TextDecoder().decode(chunk.value)
        }
        reader.cancel().catch(() => {})
        ctx.check('the live stream opens from the snapshot cursor and says ready', stream.status === 200 && text.includes('event: ready'))
      } else ctx.check('the live stream opens', false, String(stream))
    })

    await step('r1', 'Rules across the whole run', { needs: ['a1'] }, async ctx => {
      const runsNow = (await A.records('agentRuns')).map(r => r.data && { id: r.id, ...r.data })
      const activity = await A.records('activity')
      const bad = []
      for (const r of runsNow) {
        const page = await A.api.runs.events(r.id, 0)
        const last = page.events.at(-1)?.type
        const expect = { done: 'done', failed: 'failed', stopped: 'stopped', waiting_input: 'question' }[r.state]
        if (expect && last !== expect) bad.push(`${r.id} ${r.state} ends with ${last}`)
        if (!seqOk(page.events)) bad.push(`${r.id} has a gap`)
        if (r.state !== 'done' && activity.some(a => a.id === `act-${r.id}`)) bad.push(`${r.id} ${r.state} has a result comment`)
      }
      ctx.fact('runs checked', runsNow.length)
      ctx.check('every run’s state matches its last event, with no gaps, and only done runs post results', bad.length === 0, bad.join('; '))
      const calls = agentCalls(agent.calls).filter(c => !c.ended)
      ctx.fact('agent starts', { total: calls.length, real: calls.filter(c => c.real).length, standIn: calls.filter(c => !c.real).length })
      const cost = runsNow.reduce((s, r) => s + (r.costUsd ?? 0), 0)
      ctx.fact('agent cost reported by the runs (USD)', cost.toFixed(4))
      if (local) {
        const keys = mail.all().map(m => m.key).filter(Boolean)
        ctx.check('no email was sent twice with one idempotency key', new Set(keys).size === keys.length)
      }
    })
  } finally {
    process.off('SIGINT', interrupted)
    process.off('SIGTERM', interrupted)
    await tearDown()
  }
  const failed = record.failed()
  console.log(`\nRecord: ${record.file}`)
  console.log(failed.length ? `Failed steps: ${failed.join(', ')}` : 'Every step that ran passed.')
  return failed.length ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().then(code => {
    process.exitCode = code
    setTimeout(() => process.exit(code), 5000).unref()
  }, error => {
    console.error(error)
    process.exit(1)
  })
}
