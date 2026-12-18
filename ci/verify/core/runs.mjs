import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const repo = resolve(import.meta.dirname, '../../..')
export const evidenceRoot = process.env.LEGAN_VERIFY_OUT ?? join(homedir(), 'tmp', 'legan-verify')
export const scratchRoot = join(tmpdir(), 'legan-verify-scratch')

export const evidenceDir = run => join(evidenceRoot, run)
export const scratchDir = run => join(scratchRoot, run)
export const statePath = run => join(scratchDir(run), 'state.json')
const accountPath = run => join(scratchDir(run), 'account.json')

export function readState(run) {
  if (!run) throw new Error('name the run, as stack up printed it')
  if (!existsSync(statePath(run))) throw new Error(`no run ${run} on this machine; start one with stack up, or see stack list`)
  touch(run)
  return JSON.parse(readFileSync(statePath(run), 'utf8'))
}

export function touch(run) {
  try {
    utimesSync(statePath(run), new Date(), new Date())
  } catch {}
}

export const readAccount = run => (existsSync(accountPath(run)) ? JSON.parse(readFileSync(accountPath(run), 'utf8')) : {})
export const saveAccount = (run, account) => writeFileSync(accountPath(run), JSON.stringify(account) + '\n', { mode: 0o600 })

export function commandOf(pid) {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

export const ownsPid = (pid, run) => Boolean(pid) && commandOf(pid).includes(`supervisor.mjs ${run}`)

export function runsHere() {
  if (!existsSync(scratchRoot)) return []
  return readdirSync(scratchRoot)
    .filter(run => existsSync(statePath(run)))
    .map(run => JSON.parse(readFileSync(statePath(run), 'utf8')))
    .filter(state => state.repo === repo)
}

export const head = () => execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
