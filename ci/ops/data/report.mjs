import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { SetupError } from './railway.mjs'

export function reporter(io, json) {
  const steps = []
  return {
    steps,
    step(status, name, detail) {
      steps.push({ status, name, detail })
      if (!json) io.out(`${status.padEnd(7)} ${name.padEnd(10)} ${detail}`)
    },
    finish(code, line, extra = {}) {
      if (json) io.out(JSON.stringify({ ok: code === 0, result: line, steps, ...extra }))
      else io.out(line)
      return code
    },
  }
}

export const backupsFolder = (io, out) => resolve(io.cwd, out ?? join(io.env.HOME || homedir(), 'legan-backups'))

export async function guarded(io, json, body) {
  const report = reporter(io, json)
  try {
    return await body(report)
  } catch (error) {
    if (error instanceof SetupError || error instanceof UsageError) return report.finish(2, error.message)
    throw error
  }
}

export class UsageError extends Error {}
