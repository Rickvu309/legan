import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { site } from './pages.mjs'

const root = join(site, '..')
const IDENTITY = 'server/src/modules/identity'
const LIMITS = 'server/src/modules/channels/limits.ts'
const COPIES = 'site/src/copy-days.json'

const SOURCES = {
  agentActions: { file: 'server/src/modules/mcp/log.ts', pattern: /^const KEPT = "interval '(\d+) days'"$/gm, unit: 'day' },
  agentReads: { file: 'server/src/modules/mcp/served.ts', pattern: /^const KEPT = "interval '(\d+) hours'"$/gm, unit: 'hour' },
  agentUndo: { file: 'server/src/modules/mcp/tools/undo.ts', pattern: /^export const recent = "done_at > clock_timestamp\(\) - interval '(\d+) hours'"$/gm, unit: 'hour' },
  session: { file: `${IDENTITY}/session.ts`, pattern: /\bSESSION_TTL = (\d+) \* DAY\b/g, unit: 'day' },
  cookie: { file: `${IDENTITY}/secrets.ts`, name: 'COOKIE_SECONDS', each: 24 * 60 * 60, unit: 'day' },
  signedOutCookie: { file: 'site/worker/index.js', pattern: /\bMax-Age=([1-9]\d*);/g, each: 24 * 60 * 60, unit: 'day' },
  leavingCookie: { file: 'site/worker/index.js', pattern: /\bLEAVING_SECONDS = (\d+)$/gm, each: 60, unit: 'minute' },
  logoutRecord: { file: 'app/src/lib/remote/leaveHere.ts', pattern: /^const WEEK = (\d+) \* 86_400_000$/gm, unit: 'day' },
  handover: { file: `${IDENTITY}/handover.ts`, pattern: /\bHANDOVER_COOKIE_SECONDS = (\d+)$/gm, each: 60, unit: 'minute' },
  code: { file: `${IDENTITY}/codes.ts`, pattern: /\bCODE_TTL: number = (\d+) \* MINUTE\b/g, unit: 'minute' },
  codeRecord: { file: `${IDENTITY}/index.ts`, pattern: /delete from identity_sign_ins where .*- (?:(\d+) \* )?DAY\)/g, unit: 'day' },
  invitationExpiry: { file: `${IDENTITY}/invitations.ts`, pattern: /\bINVITATION_TTL = (\d+) \* DAY\b/g, unit: 'day' },
  invitationRetention: { file: `${IDENTITY}/invitations.ts`, pattern: /\bINVITATION_RETENTION = (\d+) \* DAY\b/g, unit: 'day' },
  buildFolder: { file: 'runner/runner.mjs', pattern: /\bkeepWorkMs = (\d+) \* 24 \* 60 \* 60 \* 1000\b/g, unit: 'day' },
  grokHistory: { file: 'runner/grok-home.mjs', pattern: /^export const UNUSED_DAYS = (\d+)$/gm, unit: 'day' },
  buildAddress: { file: 'server/src/modules/machines/grants.ts', pattern: /^const KEEP_MS = (\d+) \* 24 \* 60 \* 60_000$/gm, unit: 'day' },
  botAnswer: { file: 'server/src/platform/days.json', name: 'deliveredMessageDays', unit: 'day' },
  finishedStep: { file: 'server/src/platform/days.json', name: 'deliveredMessageDays', unit: 'day' },
  mail: { file: LIMITS, name: 'STORED_DAYS', unit: 'day', waits: 'LEG-373' },
  held: { file: LIMITS, name: 'HELD_DAYS', unit: 'day', waits: 'LEG-373' },
  strangerAddress: { file: LIMITS, name: 'STRANGER_ADDRESS_DAYS', unit: 'day', waits: 'LEG-373' },
  fileCopy: { file: COPIES, name: 'fileCopyDays', unit: 'day', waits: 'LEG-384' },
  databaseCopy: { file: COPIES, name: 'databaseCopyDays', unit: 'day', waits: 'LEG-384' },
  erasedAccount: { file: COPIES, name: 'erasedAccountDays', unit: 'day', waits: 'LEG-384' },
  pairingFailure: { file: 'server/src/modules/machines/days.json', name: 'pairingFailureMinutes', unit: 'minute', waits: 'LEG-384' },
  hubLog: { file: 'runner/hub-log.mjs', pattern: /^const KEEP_DAYS = (\d+)$/gm, unit: 'day' },
  hubTold: { file: 'runner/hub-invite.mjs', pattern: /^export const TOLD_DAYS = (\d+)$/gm, unit: 'day' },
  hubHeard: { file: 'runner/hub-limits.mjs', pattern: /^const HEARD_MINUTES = (\d+)$/gm, unit: 'minute' },
  hubRecord: { file: 'runner/hub-usage.mjs', pattern: /^const KEEP_DAYS = (\d+)$/gm, unit: 'day' },
  hubPlan: { file: 'server/src/modules/machines/hub-plan.ts', pattern: /^export const PLAN_DAYS = (\d+)$/gm, unit: 'day' },
  onTimes: { file: 'server/src/modules/machines/on-times.ts', pattern: /^const KEEP_DAYS = (\d+)$/gm, unit: 'day' },
  tailscaleLink: { file: 'server/src/modules/machines/tailscale-sign-in.ts', pattern: /^export const LINK_LIVES_MS = (\d+) \* 60_000$/gm, unit: 'minute' },
  hubCounts: { file: 'server/src/modules/machines/hub-usage.ts', pattern: /^const MAX_AGE_DAYS = (\d+)$/gm, unit: 'day' },
}
const SUMS = { mailInCopy: ['mail', 'databaseCopy'], heldInCopy: ['held', 'databaseCopy'] }

export const TIME_FILES = [...new Set(Object.values(SOURCES).map(({ file }) => file).filter(Boolean))]

export const inWords = (count, unit) => `${count} ${unit}${count === 1 ? '' : 's'}`

export function onlyMatch(text, pattern, where) {
  const found = [...text.matchAll(pattern)]
  if (found.length !== 1) throw new Error(`${where} should say this once, and says it ${found.length} times: ${pattern.source}`)
  return Number(found[0][1] ?? 1)
}

async function count({ file, name, pattern, each = 1 }) {
  const path = file && join(root, file)
  if (!path || !existsSync(path)) return null
  const text = readFileSync(path, 'utf8')
  const value = pattern ? onlyMatch(text, pattern, file)
    : file.endsWith('.json') ? JSON.parse(text)[name]
      : (await import(pathToFileURL(path)))[name]
  if (value === undefined) return null
  const whole = value / each
  if (!Number.isInteger(whole) || whole < 1) throw new Error(`${file} gives ${name ?? pattern.source} as ${value}, which the Privacy page cannot say`)
  return whole
}

export async function readTimes() {
  const counts = {}
  for (const [key, source] of Object.entries(SOURCES)) {
    counts[key] = await count(source)
    if (counts[key] === null && !source.waits) throw new Error(`${source.file} no longer says ${key}, which the Privacy page needs`)
  }
  const waiting = ({ waits, unit }) => `[${waits}: ${unit}s]`
  const times = Object.entries(SOURCES).map(([key, source]) => [key, counts[key] === null ? waiting(source) : inWords(counts[key], source.unit)])
  const sums = Object.entries(SUMS).map(([key, parts]) => {
    const missing = parts.find(part => counts[part] === null)
    return [key, missing ? waiting(SOURCES[missing]) : inWords(parts.reduce((sum, part) => sum + counts[part], 0), 'day')]
  })
  return Object.fromEntries([...times, ...sums])
}
