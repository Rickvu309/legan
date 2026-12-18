import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { smoke } from '../../smoke.mjs'
import { readLive, runProgram, sleep } from './platform.mjs'

export function releaseSteps({ io, env, root, logs, waitMs, pollMs }) {
  const step = async (name, command, args, { cwd = root, timeout, shown = [command, ...args].join(' ') }) => {
    const log = join(logs, `${name}.log`)
    io.out(`run     ${shown}`)
    const r = await runProgram(command, args, { cwd, env, timeout, log })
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

export async function smokeLive({ io, siteUrl, backend, fallback }) {
  const live = await readLive(siteUrl)
  const results = await smoke({ site: siteUrl, backend, version: live.backend.commit ?? fallback, siteVersion: live.site.commit ?? fallback })
  for (const r of results.filter(r => !r.ok)) io.out(`fail    smoke ${r.name}: ${r.detail}`)
  const failed = results.filter(r => !r.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  return { failed, live }
}
