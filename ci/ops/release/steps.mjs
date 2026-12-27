import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { smoke } from '../../smoke.mjs'
import { hostOf, isNeeded, liveAddresses, placesOf, readApps, readSaves, refusedLine, unknownLine, untilOf } from './address.mjs'
import { ask, readLive, runProgram, sleep } from './platform.mjs'
import { countRequests, isDailyLimit, limitReached } from './budget.mjs'

const LONGEST_WAIT = 8

export function releaseSteps({ io, env, root, logs, waitMs, pollMs }) {
  const step = async (name, command, args, { cwd = root, timeout, input, shown = [command, ...args].join(' ') }) => {
    const log = join(logs, `${name}.log`)
    io.out(`run     ${shown}`)
    const r = await runProgram(command, args, { cwd, env, timeout, log, input })
    if (r.code === 0) return true
    io.out(`failed  ${command} ${args[0]} ${r.reason ?? `exited ${r.code}`}, its output is in ${log}`)
    return false
  }
  const carried = (log, ok = true) => {
    const lines = readFileSync(log, 'utf8').split('\n')
    for (const line of lines) {
      const sent = line.match(/^Asked (\S+) (\d+) times?$/)
      if (sent) countRequests(sent[1], Number(sent[2]))
      if (/^Carried \d+ files/.test(line)) io.out(`ok      ${line}`)
      const stop = line.match(/^Not carried from (\S+): .*/)
      if (!stop) continue
      if (isDailyLimit(429, line)) throw limitReached(stop[1])
      io.out(`failed  ${line}`)
    }
    if (ok && !lines.some(line => line.startsWith('Carried '))) io.out(`note    the site deploy printed no Carried line, its output is in ${log}`)
    return ok
  }
  const waitFor = async (label, ready, { steady = false } = {}) => {
    const start = Date.now()
    let gap = pollMs
    while (Date.now() - start < waitMs) {
      if (await ready()) {
        io.out(`ok      ${label} after ${Math.round((Date.now() - start) / 1000)}s`)
        return true
      }
      await sleep(gap)
      if (!steady) gap = Math.min(gap * 2, pollMs * LONGEST_WAIT)
    }
    io.out(`failed  ${label}: not within ${Math.round(waitMs / 1000)}s`)
    return false
  }
  return { step, carried, waitFor }
}

export const backendAnswers = ({ siteUrl, backend, sha }) => async () => {
  for (const origin of [backend, siteUrl]) if ((await ask(origin, '/api/health')).json?.version !== sha) return false
  return true
}

export async function backendSaves({ io, root, siteUrl, at = null }) {
  const { known, problem, apps, move: { state } } = at ?? await readApps({ root, site: siteUrl, live: await readLive(siteUrl) })
  if (!known) io.out(unknownLine(problem))
  let ok = true
  let once = new Map()
  for (const { address, app, needed, until } of [
    { address: siteUrl, needed: true },
    ...placesOf(apps).map(place => ({ address: place.address, app: place.isReady ? null : place.app, needed: isNeeded(place, state), until: untilOf(place) })),
  ]) {
    let found = await readSaves(address, { foreignAt: siteUrl, once })
    for (let tries = 1; found.saves === 'unknown' && tries < 3; tries++) {
      await sleep(1000)
      once = new Map()
      found = await readSaves(address, { foreignAt: siteUrl, once })
    }
    if (found.saves === 'accepted') io.out(`ok      the backend accepts changes from ${hostOf(address)}`)
    else if (!needed) io.out(`note    ${found.saves === 'refused' ? refusedLine(address, app) : found.detail}. Nobody is sent there before ${until}`)
    else {
      ok = false
      io.out(`failed  ${found.saves === 'refused' ? refusedLine(address, app) : `whether ${hostOf(address)} can save is unknown: ${found.detail}`}`)
    }
  }
  return ok
}

export const smokeCommand = ({ siteUrl, apps, backend }) => `node ci/smoke.mjs ${siteUrl}${apps.map(app => ` --app ${app.key}=${[app.address, ...app.old].join(',')}`).join('')}${apps[0]?.next ? ` --next ${apps[0].next}` : ''}${(apps[0]?.ready ?? []).map(one => ` --ready ${one.key}=${one.address}`).join('')} --backend ${backend} --version <backend commit> --site-version <site commit>`

export async function smokeLive({ io, root, siteUrl, backend, fallback, move = null, needAt = null, looks, once = new Map() }) {
  const live = await readLive(siteUrl, { once })
  const { known, problem, apps } = liveAddresses(root, { ...live, deployed: fallback })
  if (!known) io.out(unknownLine(problem))
  const results = await smoke({ site: siteUrl, apps, move, needAt, backend, version: live.backend.commit ?? fallback, siteVersion: live.site.commit ?? fallback, looks, once })
  for (const r of results.filter(r => !r.ok)) io.out(`fail    smoke ${r.name}: ${r.detail}`)
  for (const r of results.filter(r => r.note)) io.out(`note    smoke ${r.name}: ${r.detail}`)
  const failed = results.filter(r => !r.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  return { failed, live, refused: results.some(r => !r.ok && (r.refused || r.name === 'site saves')) }
}
