import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { localTarget, newDriveDir, withDriver } from './core/drive.mjs'
import { APP_READY } from './core/driver.mjs'
import { liveRecords, signedFetch } from './core/signed.mjs'
import { proof } from './core/stack-control.mjs'
import { journeyNames, parseStep } from './core/steps.mjs'
import { run as drive } from './drive.mjs'

export const summary = 'run a named journey from ci/verify/journeys/, or a script that exports default async function (kit)'

const DRIVE_OPTIONS = ['--fresh', '--base [<ref>]', '--base-run <run>', '--timeout <ms>', '--json']

const USAGE = () => `Usage:
  node ci/verify.mjs journey <run> <journey|file.steps> [${DRIVE_OPTIONS.join('] [')}]
  node ci/verify.mjs journey <run> <file.mjs> [--fresh] [--timeout <ms>]

A journey is a steps file. journey <run> sign-in is drive <run> --steps ci/verify/journeys/sign-in.steps, and takes
those drive options; drive --help says what each does. Journeys: ${journeyNames().join(', ')}.

When steps cannot say it, write a file that exports default async function (kit). The kit has step(text) for any
drive step, page (the Chrome driver in ci/verify/core/browser.mjs), api(method, path, body) as the signed-in person,
records(collection), shot(name), ready() and note(line). It fails when the function throws.`

export async function run(argv, io) {
  const [runId, file, ...rest] = argv
  if (!runId || runId === '--help' || !file) {
    io[runId === '--help' ? 'out' : 'err'](USAGE())
    return runId === '--help' ? 0 : 2
  }
  if (!file.endsWith('.mjs')) return drive([runId, '--steps', file, ...rest], io)
  let values
  try {
    ({ values } = parseArgs({ args: rest, options: { fresh: { type: 'boolean' }, timeout: { type: 'string' } } }))
  } catch (error) {
    io.err(`${error.message}\n\n${USAGE()}`)
    return 2
  }
  let target
  try {
    target = localTarget(runId, { fresh: values.fresh })
  } catch (error) {
    io.err(error.message)
    return 2
  }
  const { default: script } = await import(pathToFileURL(resolve(file)).href)
  const dir = newDriveDir(target.root)
  return withDriver(target, { dir, timeout: Number(values.timeout ?? 8000) }, async ({ page, driver }) => {
    const kit = {
      page, site: target.site, dir, account: target.account, shot: name => driver.shot(name), ready: () => page.js(APP_READY),
      step: text => driver.run(parseStep(text)),
      api: async (method, path, body) => {
        const res = await signedFetch(runId, path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
        return { status: res.status, data: await res.json().catch(() => null) }
      },
      records: collection => liveRecords(runId, collection),
      note: line => proof(runId, `- ${line}`),
    }
    try {
      await script(kit)
      proof(runId, `- journey ${file}: passed, ${dir}`)
      io.out(`passed: ${dir}`)
      return 0
    } catch (error) {
      await driver.shot('journey-failed').catch(() => {})
      proof(runId, `- journey ${file}: failed (${error.message}), ${dir}`)
      io.out(`FAIL ${error.message}\n${dir}`)
      return 1
    }
  })
}
