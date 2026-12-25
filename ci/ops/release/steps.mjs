import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { smoke } from '../../smoke.mjs'
import { hostOf, isNeeded, liveAddresses, placesOf, readApps, readSaves, refusedLine, unknownLine, untilOf } from './address.mjs'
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
  const { known, problem, apps, move: { state } } = await readApps({ root, site: siteUrl, live: await readLive(siteUrl) })
  if (!known) io.out(unknownLine(problem))
  let ok = true
  for (const { address, app, needed, until } of [
    { address: siteUrl, needed: true },
    ...placesOf(apps).map(place => ({ address: place.address, app: place.app, needed: isNeeded(place, state), until: untilOf(place) })),
  ]) {
    let found = await readSaves(address)
    for (let tries = 1; found.saves === 'unknown' && tries < 3; tries++) {
      await sleep(1000)
      found = await readSaves(address)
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

export const smokeCommand = ({ siteUrl, apps, backend }) => `node ci/smoke.mjs ${siteUrl}${apps.map(app => ` --app ${app.key}=${[app.address, ...app.old].join(',')}`).join('')}${apps[0]?.next ? ` --next ${apps[0].next}` : ''} --backend ${backend} --version <backend commit> --site-version <site commit>`

export async function smokeLive({ io, root, siteUrl, backend, fallback, move = null, needAt = null }) {
  const live = await readLive(siteUrl)
  const { known, problem, apps } = liveAddresses(root, { ...live, deployed: fallback })
  if (!known) io.out(unknownLine(problem))
  const results = await smoke({ site: siteUrl, apps, move, needAt, backend, version: live.backend.commit ?? fallback, siteVersion: live.site.commit ?? fallback })
  for (const r of results.filter(r => !r.ok)) io.out(`fail    smoke ${r.name}: ${r.detail}`)
  for (const r of results.filter(r => r.note)) io.out(`note    smoke ${r.name}: ${r.detail}`)
  const failed = results.filter(r => !r.ok).length
  io.out(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`)
  return { failed, live, refused: results.some(r => !r.ok && (r.refused || r.name === 'site saves')) }
}
