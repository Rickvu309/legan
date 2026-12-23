import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { head, ownsPid, readAccount, readState, repo } from './runs.mjs'
import { cookieHeader } from './session.mjs'

const NODE = '24.24.0'

const check = (name, ok, detail = '') => ({ name, ok: Boolean(ok), ...(detail ? { detail } : {}) })

export function machineChecks() {
  let chrome = ''
  try {
    chrome = findChrome()
  } catch (error) {
    chrome = error.message.split('\n').at(-1)
  }
  return [
    check(`Node is ${NODE}`, process.versions.node === NODE, `this is ${process.versions.node}`),
    check('the pinned headless Chrome is installed', existsSync(chrome), chrome),
    ...['app', 'server'].map(dir => check(`${dir}/node_modules exists`, existsSync(join(repo, dir, 'node_modules')), `bun install --frozen-lockfile --cwd ${dir}`)),
  ]
}

const status = url => fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) }).then(r => r.status).catch(e => e.message)

export async function runChecks(run) {
  const state = readState(run)
  const checks = [
    check('stack up finished', state.ready, state.failed ?? ''),
    check('the run is ours and alive', ownsPid(state.pid, run), `pid ${state.pid}`),
  ]
  if (!state.ready) return { state, checks }
  checks.push(check('server answers /api/health', (await status(`${state.server}/api/health`)) === 200))
  checks.push(check('the Worker serves /login', (await status(`${state.site}/login`)) === 200))
  checks.push(check('the Worker passes /api to the server', (await status(`${state.site}/api/health`)) === 200))
  const control = await fetch(`${state.control}/health`, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null)
  checks.push(check('mail, Telegram and runner stand-ins answer', control?.ok === true, control ? `${control.runners.length} runner running` : 'the control port is down'))
  const account = readAccount(run)
  if (account.session) {
    const res = await fetch(`${state.site}/api/auth/session`, { headers: { cookie: cookieHeader(account.session), origin: state.site }, signal: AbortSignal.timeout(5000) }).catch(() => null)
    checks.push(check('the saved session is signed in', res?.status === 200, account.slug ? `workspace ${account.slug}` : ''))
  }
  return { state, checks, stale: !state.ref && state.commit !== head() ? `built from ${state.commit}, HEAD is ${head()}; stack up again to drive this change` : null }
}
