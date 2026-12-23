import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { smoke } from '../../smoke.mjs'
import { hostOf, readMove, readSaves, refusedLine, taskAt } from './address.mjs'
import { readLive, runProgram, sleep } from './platform.mjs'

export function releaseSteps({ io, env, root, logs, waitMs, pollMs }) {
  const step = async (name, command, args, { cwd = root, timeout, input, shown = [command, ...args].join(' ') }) => {
    const log = join(logs, `${name}.log`)
    io.out(`run     ${shown}`)
    const r = await runProgram(command, args, { cwd, env, timeout, log, input })
    if (r.code === 0) return true
    io.out(`failed  ${command} ${args[0]} ${r.reason ?? `exited ${r.code}`}, its output is in ${log}`)
    return false
  }
  const carried = log => {
    const lines = readFileSync(log, 'utf8').split('\n').filter(line => /^(Carried \d+ files|Could not read the live release)/.test(line))
    for (const line of lines) io.out(`ok      ${line}`)
    if (!lines.length) io.out(`note    the site deploy printed no Carried line, its output is in ${log}`)
    return true
  }
  const waitFor = async (label, ready) => {
    const start = Date.now()
    while (Date.now() - start < waitMs) {
      if (await ready()) {
        io.out(`ok      ${label} after ${Math.round((Date.now() - start) / 1000)}s`)
        return true
      }
      await sleep(pollMs)
    }
    io.out(`failed  ${label}: not within ${Math.round(waitMs / 1000)}s`)
    return false
  }
  return { step, carried, waitFor }
}

export async function backendSaves({ io, root, siteUrl }) {
  const task = taskAt(root, (await readLive(siteUrl)).site.commit)
  const needed = task && (await readMove(siteUrl, task)).state !== 'never'
  let ok = true
  for (const address of [siteUrl, ...(task ? [task] : [])]) {
    const second = address === task
    let found = await readSaves(address)
    for (let tries = 1; found.saves === 'unknown' && tries < 3; tries++) {
      await sleep(1000)
      found = await readSaves(address)
    }
    if (found.saves === 'accepted') io.out(`ok      the backend accepts changes from ${hostOf(address)}`)
    else if (second && !needed) io.out(`note    ${found.saves === 'refused' ? refusedLine(address, true) : found.detail}. Nobody is sent there before the move`)
    else {
      ok = false
      io.out(`failed  ${found.saves === 'refused' ? refusedLine(address, second) : `whether ${hostOf(address)} can save is unknown: ${found.detail}`}`)
    }
  }
  return ok
}

export const smokeCommand = ({ siteUrl, task, backend }) => `node ci/smoke.mjs ${siteUrl}${task ? ` --task ${task}` : ''} --backend ${backend} --version <backend commit> --site-version <site commit>`

export async function smokeLive({ io, root, siteUrl, backend, fallback, move = null, needTask = false }) {
  const live = await readLive(siteUrl)
  const task = taskAt(root, live.site.commit)
  const results = await smoke({ site: siteUrl, task, move, needTask, backend, version: live.backend.commit ?? fallback, siteVersion: live.site.commit ?? fallback })
  for (const r of results.filter(r => !r.ok)) io.out(`fail    smoke ${r.name}: ${r.detail}`)
  for (const r of results.filter(r => r.note)) io.out(`note    smoke ${r.name}: ${r.detail}`)
  const failed = results.filter(r => !r.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  return { failed, live, refused: results.some(r => !r.ok && r.name.endsWith(' saves')) }
}
