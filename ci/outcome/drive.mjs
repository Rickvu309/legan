import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { newRequestId } from '../../app/src/lib/remote/index.ts'
import { browser } from '../acceptance.mjs'
import { cleanEnv } from '../acceptance/clean-env.mjs'
import { LimitReached, MARGIN, writeWhole } from './ledger.mjs'
import { holdFor } from './nightly.mjs'
import { agentCommand, freePort, mailbox, serverProcess, startPostgres, startTelegram } from '../acceptance/local.mjs'

const TERMINAL = ['done', 'failed', 'stopped', 'waiting_input', 'lost']
const FILE_KIND = { csv: 'xlsx', md: 'md', docx: 'docx', pdf: 'pdf', txt: 'txt' }
const sleep = ms => new Promise(r => setTimeout(r, ms))
const slug = () => randomBytes(3).toString('hex')

async function until(check, label, ms, every = 1000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(every)) {
    const value = await check()
    if (value) return value
  }
  throw new Error(`timed out after ${Math.round(ms / 1000)}s waiting for ${label}`)
}

export async function pool(items, jobs, fn) {
  const results = Array.from({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, worker))
  return results
}

export function commitOf(code) {
  return spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: code, encoding: 'utf8' }).stdout.trim() || 'unknown'
}

export async function startStack({ code, agent = 'claude', engine = 'new', claude = null, codex = null, say = () => {} }) {
  const root = resolve(code)
  if (!existsSync(join(root, 'server/node_modules'))) throw new Error(`${root}/server has no node_modules; run: (cd ${root}/server && bun install --frozen-lockfile)`)
  const work = mkdtempSync(join(tmpdir(), 'legan-outcome-'))
  const cleanup = []
  const stop = async () => {
    for (const fn of cleanup.reverse()) await Promise.resolve().then(fn).catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }
  try {
    const pg = await startPostgres(work)
    cleanup.push(() => pg.stop())
    const telegram = await startTelegram()
    cleanup.push(() => telegram.stop())
    const origin = 'http://localhost:8788'
    const server = serverProcess({ root, work, databaseUrl: pg.url, port: await freePort(), origin, telegramUrl: telegram.url, env: { DECK_ENGINE: engine === 'new' ? 'on' : 'off' } })
    cleanup.push(() => server.stop())
    await server.start()
    say(`server from ${root} at ${server.url}`)
    const mail = mailbox(server.mailLog)
    const b = browser(server.url, origin)
    const email = `owner-${slug()}@studio-example.vn`
    const started = await b.json('POST', '/auth/start', { email })
    if (started.status !== 204) throw new Error(`sign-in start answered ${started.status}`)
    const codeSent = await until(() => mail.to(email).map(m => /\b(\d{6})\b/.exec(m.body.text ?? '')?.[1]).find(Boolean), 'the sign-in mail', 15_000, 200)
    const verified = await b.json('POST', '/auth/verify', { email, code: codeSent })
    if (verified.status !== 200) throw new Error(`sign-in verify answered ${verified.status}`)
    let machineId = null
    if (agent) {
      const realClaude = claude ?? spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim()
      const realCodex = codex ?? spawnSync('sh', ['-c', 'command -v codex'], { encoding: 'utf8' }).stdout.trim()
      if (agent === 'claude' && !realClaude) throw new Error('no claude on PATH; pass --claude <path>')
      if (agent === 'codex' && !realCodex) throw new Error('no codex on PATH; pass --codex <path>')
      const capped = join(work, 'claude-capped')
      writeFileSync(capped, `#!/bin/sh\nif [ "$1" = "--version" ] || [ ! -f "${work}/budget" ]; then exec "${realClaude}" "$@"; fi\nexec "${realClaude}" "$@" --max-budget-usd "$(cat "${work}/budget")"\n`, { mode: 0o755 })
      const shim = agentCommand(work, agent === 'claude' ? capped : realClaude)
      const runnerHome = join(work, 'runner-home')
      const env = { ...cleanEnv(process.env, { real: true }), LEGAN_HOME: runnerHome, LEGAN_CLAUDE: shim.path, LEGAN_CODEX: realCodex || join(work, 'no-codex'), LEGAN_GROK: join(work, 'no-grok'), ACCEPTANCE_AGENT_CALLS: shim.calls, ACCEPTANCE_REAL_CLAUDE: shim.realClaude }
      const cli = join(root, 'runner/cli.mjs')
      const pairing = await b.api.machines.pairingCode()
      const pair = spawnSync(process.execPath, [cli, 'pair', pairing.code, '--server', server.url, '--name', 'Studio computer'], { env, encoding: 'utf8' })
      if (pair.status !== 0) throw new Error(`runner pair failed: ${(pair.stderr || pair.stdout).slice(0, 300)}`)
      machineId = JSON.parse(readFileSync(join(runnerHome, 'runner.json'), 'utf8')).machineId
      const runner = spawn(process.execPath, [cli, 'start'], { env, stdio: ['ignore', 'ignore', 'ignore'] })
      cleanup.push(() => runner.exitCode === null && runner.kill('SIGTERM'))
      await until(async () => (await b.records('computers')).find(c => c.id === machineId && c.data.status === 'online'), 'the computer to come online', 30_000)
    }
    return { b, machineId, server, work, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

const ended = (b, runId, ms) => until(async () => {
  const r = await b.api.runs.get(runId)
  return TERMINAL.includes(r.state) && r
}, `run ${runId}`, ms, 3000)

function purse(ledger, budgetFile, artefacts) {
  let item = null
  return {
    buy() {
      if (!ledger) return
      const allowed = ledger.left() - holdFor(artefacts)
      if (allowed - MARGIN < 0.5) throw new LimitReached()
      item = ledger.take('agent', allowed)
      writeWhole(budgetFile, (allowed - MARGIN).toFixed(2))
    },
    pay(usd) {
      if (item) ledger.settle(item, usd)
      item = null
    },
  }
}

export const engineOf = deck => (deck.design ? 'new' : 'old')

async function saveExport(b, docId, path) {
  const res = await b.fetch(b.api.documents.exportUrl(docId))
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (res.status !== 200) throw new Error(`export of ${docId} answered ${res.status}`)
  writeFileSync(path, bytes)
  return path
}

export async function runTask(stack, task, { outDir, model, agent, engine = 'new', timeoutMs, ledger = null, before = 0, say = () => {} }) {
  const { b, machineId } = stack
  const dir = join(outDir, task.id)
  mkdirSync(dir, { recursive: true })
  const kept = join(dir, 'run.json')
  const earlier = ledger && existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')).steps : []
  const project = `prj-${task.id}-${slug()}`
  const at = new Date().toISOString()
  const files = []
  for (const f of await task.files()) {
    const ref = await b.api.files.upload(new Blob([f.bytes], { type: f.type }), { name: f.name, idempotencyKey: `${project}-${f.name}` })
    const ext = f.name.split('.').at(-1)
    files.push({ id: ref.id, fileId: ref.id, name: ref.name, kind: FILE_KIND[ext] ?? ext, size: ref.size, addedAt: at.slice(0, 10), addedBy: 'me', usedByLegan: true })
  }
  await b.mutate([{ op: 'put', collection: 'projects', id: project, baseRev: 0, data: { id: project, ...task.project, status: 'started', files } }])
  const result = { task: task.id, lang: task.lang, steps: [] }
  let reportDoc = null
  for (const [i, step] of task.steps.entries()) {
    const issue = `${task.id.slice(0, 3).toUpperCase()}-${i + 1}`
    await b.mutate([{ op: 'put', collection: 'issues', id: issue, data: { id: issue, title: step.title, status: 'todo', priority: 'none', project, team: 'studio', creator: 'me', created: at.slice(0, 10) } }])
    const started = Date.now()
    const entry = { kind: step.kind, title: step.title }
    result.steps.push(entry)
    if (earlier[i]?.file) {
      Object.assign(entry, earlier[i])
      if (step.kind === 'report') reportDoc = await putDocument(stack, join(dir, `${i + 1}-report.document.json`))
      say(`${task.id} step ${i + 1} was already done`)
      continue
    }
    const money = purse(ledger, join(stack.work, 'budget'), before + i + 1)
    try {
      if (result.steps.some(s => s.unscored)) throw new LimitReached()
      money.buy()
      const first = await b.api.runs.start({ requestId: newRequestId(), sessionId: `ses-${task.id}-${i}-${slug()}`, issueId: issue, projectId: project, sources: step.fromReport && reportDoc ? [reportDoc] : undefined, title: step.title, message: step.message, agent, model, machineId })
      say(`${task.id} step ${i + 1} (${step.kind}) started ${first.id}`)
      let run = await ended(b, first.id, timeoutMs)
      money.pay(run.costUsd)
      const asked = run.state === 'waiting_input' ? run.question : null
      if (asked !== null) {
        money.buy()
        const next = await b.api.runs.answer(first.id, { requestId: newRequestId(), text: 'Use your best judgement and go ahead without asking again.' })
        run = await ended(b, next.id, timeoutMs)
        money.pay(run.costUsd)
      }
      Object.assign(entry, { runId: run.id, model: run.model ?? null, state: run.state, asked, error: run.error ?? null, files: run.files?.map(f => f.path) ?? [], costUsd: run.costUsd ?? null, seconds: Math.round((Date.now() - started) / 1000) })
      if (/maximum budget/i.test(run.error ?? '')) throw new LimitReached()
      if (run.state !== 'done') throw new Error(`run ended ${run.state}${run.error ? `: ${run.error}` : ''}`)
      const docId = await until(async () => (await b.record('issues', issue))?.data?.document, `the ${step.kind} document on ${issue}`, 30_000)
      const doc = await b.record('documents', docId)
      const isDeck = doc.data.kind === 'deck'
      entry.docKind = isDeck ? 'deck' : 'report'
      if (entry.docKind !== step.kind) throw new Error(`asked for a ${step.kind}, Legan made a ${entry.docKind}`)
      if (isDeck) entry.engine = engineOf(doc.data)
      if (isDeck && entry.engine !== engine) throw new Error(`asked for a deck from the ${engine} deck engine, but the ${entry.engine} one made it, so it is not scored`)
      const base = `${i + 1}-${step.kind}`
      writeFileSync(join(dir, `${base}.document.json`), JSON.stringify(doc.data, null, 2))
      entry.file = await saveExport(b, docId, join(dir, `${base}.${isDeck ? 'pptx' : 'docx'}`))
      if (step.kind === 'report') reportDoc = docId
      say(`${task.id} step ${i + 1} done in ${entry.seconds}s`)
    } catch (error) {
      money.pay()
      entry.problem = error.message
      if (error instanceof LimitReached) entry.unscored = true
      say(`${task.id} step ${i + 1} failed: ${error.message}`)
    }
    writeWhole(kept, JSON.stringify(result, null, 2))
  }
  return result
}

async function putDocument({ b }, saved) {
  const data = JSON.parse(readFileSync(saved, 'utf8'))
  const id = `${data.kind === 'deck' ? 'deck' : 'doc'}-replay-${slug()}`
  const [r] = await b.mutate([{ op: 'put', collection: 'documents', id, baseRev: 0, data: { ...data, id, issue: null, project: null } }])
  if (r.status !== 'applied') throw new Error(`the saved document ${saved} was not applied (${r.status}${r.error ? `: ${r.error.code ?? r.error}` : ''})`)
  return id
}

export async function replayDocument(stack, saved, outPath) {
  return saveExport(stack.b, await putDocument(stack, saved), outPath)
}
