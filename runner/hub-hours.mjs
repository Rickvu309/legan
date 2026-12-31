import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { COUNTS, createLines, missing, pathsOf } from './hub-usage.mjs'

const QUARTER_MS = 15 * 60_000

export const quarterOf = at => new Date(Math.floor(Date.parse(at) / QUARTER_MS) * QUARTER_MS).toISOString()

async function addDay(file, quarters) {
  const take = createLines()
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    const record = take(line)
    if (!record || !Number.isFinite(Date.parse(record.at))) continue
    const at = quarterOf(record.at)
    const quarter = quarters.get(at) ?? { at, tokens: 0, requests: 0 }
    quarter.tokens += COUNTS.reduce((sum, name) => sum + record[name], 0)
    quarter.requests++
    quarters.set(at, quarter)
  }
}

export async function readHours(home, days) {
  const quarters = new Map()
  try {
    for (const day of days) await addDay(join(pathsOf(home).records, `${day}.jsonl`), quarters).catch(missing(undefined))
  } catch {
    return []
  }
  return [...quarters.values()].toSorted((a, b) => a.at.localeCompare(b.at))
}
