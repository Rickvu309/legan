import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join, resolve } from 'node:path'
import { mailbox } from '../../acceptance/local.mjs'
import { ownerOf } from '../../../app/scripts/heavy-slot.mjs'
import { sizeOf, tail } from './logs.mjs'
import { processesUnder } from '../../verify/core/homes.mjs'
import { commandOf } from '../../verify/core/runs.mjs'

export const APP = '/assets/app/'
export const repo = resolve(import.meta.dirname, '../../..')
export const home = join(repo, '.legan')
export const statePath = join(home, 'state.json')
export const cookiePath = join(home, 'cookie')
export const mailPath = join(home, 'mail.jsonl')
export const viteBin = join(repo, 'app/node_modules/vite/bin/vite.js')
const servePath = join(import.meta.dirname, 'serve.mjs')
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function missingInstalls() {
  const needs = { app: viteBin, server: join(repo, 'server/node_modules/embedded-postgres') }
  return Object.entries(needs).filter(([, path]) => !existsSync(path)).map(([dir]) => dir)
}

const readState = () => (existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : null)
const owns = pid => Boolean(pid) && commandOf(pid).includes(servePath)

export function touch() {
  try {
    utimesSync(statePath, new Date(), new Date())
  } catch {}
}

export function current() {
  const state = readState()
  if (!state?.ready || !owns(state.pid)) return null
  touch()
  return state
}

export const urls = state => ({ site: state.site, login: `${state.site}/login`, server: state.server, vite: state.vite, mail: mailPath })

export async function start({ fresh = false, limitMs = 180_000 } = {}) {
  if (fresh) for (const folder of ['pg', 'files']) rmSync(join(home, folder), { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  rmSync(statePath, { force: true })
  const devLog = join(home, 'dev.log')
  const devLogFrom = sizeOf(devLog)
  const log = openSync(devLog, 'a')
  const child = spawn(process.execPath, [servePath], { detached: true, stdio: ['ignore', log, log], cwd: repo, env: { ...process.env, LEGAN_STACK_OWNER: String(ownerOf() ?? '') } })
  child.unref()
  const started = Date.now()
  for (;;) {
    await sleep(250)
    const state = readState()
    if (state?.ready) return { ...state, seconds: Math.round((Date.now() - started) / 100) / 10 }
    if (state?.failed || child.exitCode !== null || Date.now() - started > limitMs) {
      const why = state?.failed ?? `${child.exitCode !== null ? `it exited with ${child.exitCode}` : `not ready after ${limitMs / 1000} s`}. Last lines of .legan/dev.log:\n${tail(devLog, devLogFrom)}`
      await stop()
      throw new Error(`dev up failed: ${why}`)
    }
  }
}

function descendants(roots) {
  const table = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map(line => line.trim().split(/\s+/).map(Number))
  const found = new Set(roots.filter(Boolean))
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, ppid] of table) {
      if (found.has(ppid) && !found.has(pid)) {
        found.add(pid)
        grew = true
      }
    }
  }
  return [...found]
}

const alive = pid => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const portOpen = port => new Promise(answer => {
  const socket = connect(port, '127.0.0.1')
  socket.once('connect', () => {
    socket.destroy()
    answer(true)
  })
  socket.once('error', () => answer(false))
})

export async function stop() {
  const state = readState()
  if (!state) return { stopped: false, processes: 0, killed: 0, ports: [], busy: [] }
  const supervisor = owns(state.pid) ? state.pid : null
  const tree = [...new Set([...descendants([supervisor, ...(state.children ?? []).filter(pid => commandOf(pid).includes(repo))]), ...processesUnder(home)])]
  if (supervisor) process.kill(supervisor, 'SIGTERM')
  for (let i = 0; i < 120 && tree.some(alive); i++) await sleep(250)
  const left = tree.filter(alive)
  for (const pid of left) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
  for (let i = 0; i < 20 && left.some(alive); i++) await sleep(250)
  const ports = [state.site, state.server, state.vite].filter(Boolean).map(url => Number(new URL(url).port)).concat(state.postgresPort ?? [])
  const busy = []
  for (const port of ports) if (await portOpen(port)) busy.push(port)
  rmSync(statePath, { force: true })
  return { stopped: true, processes: tree.length, killed: left.length, ports, busy, survivors: tree.filter(alive) }
}

export async function signIn(site, address) {
  const headers = { origin: site, 'content-type': 'application/json' }
  const before = mailbox(mailPath).to(address).length
  const started = await fetch(`${site}/api/auth/start`, { method: 'POST', headers, body: JSON.stringify({ email: address }) })
  if (started.status !== 204) throw new Error(`sign-in start answered ${started.status}`)
  let code = null
  for (let tries = 0; tries < 80 && !code; tries++) {
    code = mailbox(mailPath).to(address).slice(before).map(m => /^(\d{6})$/m.exec(m.body.text ?? '')?.[1]).filter(Boolean).at(-1) ?? null
    if (!code) await sleep(250)
  }
  if (!code) throw new Error(`no sign-in mail reached ${address} in .legan/mail.jsonl`)
  const verified = await fetch(`${site}/api/auth/verify`, { method: 'POST', headers, body: JSON.stringify({ email: address, code }) })
  const token = /__Host-legan_session=([^;]+)/.exec(verified.headers.get('set-cookie') ?? '')?.[1]
  if (verified.status !== 200 || !token) throw new Error(`sign-in verify answered ${verified.status}`)
  const expires = Math.floor(Date.now() / 1000) + 30 * 24 * 3600
  writeFileSync(cookiePath, `# Netscape HTTP Cookie File\n#HttpOnly_localhost\tFALSE\t/\tTRUE\t${expires}\t__Host-legan_session\t${token}\n`, { mode: 0o600 })
  chmodSync(cookiePath, 0o600)
  return { account: address, cookie: cookiePath }
}
