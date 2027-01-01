import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const HOUR = 3_600_000
const limits = new URL('../../../server/src/modules/files/volume.json', import.meta.url)

const file = out => join(out, 'database-volume.json')
const percent = n => Number.isInteger(n) && n >= 0 && n <= 100
const warn = (report, used, age = '') => report.step('warn', 'database', `${used}% used${age}`)

async function latest(out) {
  const reading = await readFile(file(out), 'utf8').then(JSON.parse).catch(() => null)
  if (percent(reading?.usedPercent) && (reading.warnedAt === null || (Number.isSafeInteger(reading.warnedAt) && percent(reading.warnedPercent)))) return reading
}

export async function recordVolume(report, out, stdout, clock) {
  const used = Number(/^volume used (\d+)%\r?$/m.exec(stdout)?.[1])
  if (!percent(used)) return
  const policy = await readFile(limits, 'utf8').then(JSON.parse).catch(() => null)
  if (!policy) return
  const previous = await latest(out)
  const now = Date.now()
  const urgent = used >= policy.urgentPercent && (previous?.warnedPercent ?? 0) < policy.urgentPercent
  let warnedAt = previous?.warnedAt ?? null
  let warnedPercent = previous?.warnedPercent ?? null
  if (used < policy.warnPercent) {
    warnedAt = null
    warnedPercent = null
  } else if (urgent || warnedAt === null || now - warnedAt >= policy.copyRepeatHours * HOUR) {
    warn(report, used)
    warnedAt = now
    warnedPercent = used
  }
  const reading = { usedPercent: used, readAt: clock ?? now, warnedAt, warnedPercent }
  await writeFile(file(out), JSON.stringify(reading), { mode: 0o600 }).catch(() => {})
}

export async function showVolume(report, out) {
  const reading = await latest(out)
  if (!reading || reading.warnedAt === null) return
  const hours = Math.floor((Date.now() - reading.readAt) / HOUR)
  const age = Number.isSafeInteger(reading.readAt) && hours >= 0 ? `${hours} ${hours === 1 ? 'hour' : 'hours'} old` : 'age unknown'
  warn(report, reading.usedPercent, `, ${age}`)
}
