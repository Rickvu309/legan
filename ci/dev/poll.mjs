import { setTimeout as sleep } from 'node:timers/promises'

export const NEAR_MS = 30000
export const FAR_MS = 180000
export const LATE_MS = 60000
export const NEAR_AT = 0.9
export const RAMP = 4

const between = (low, value, high) => Math.round(Math.min(high, Math.max(low, value)))

export function delayAfter(waited, { usual = 0, near = NEAR_MS, far = FAR_MS, late = LATE_MS } = {}) {
  const slow = Math.max(near, late)
  if (!(usual > 0)) return between(near, waited / RAMP, slow)
  const left = usual * NEAR_AT - waited
  if (left > near) return Math.round(left / Math.ceil(left / Math.max(far, near)))
  return between(near, near + (waited - usual) / RAMP, slow)
}

export const KNOB_MIN_MS = 1000
export const KNOB_MAX_MS = 10 * 60 * 1000

export function knobOf(knob) {
  const ms = knob === undefined || knob === null || String(knob).trim() === '' ? NaN : Number(knob)
  return Number.isFinite(ms) && ms > 0 ? Math.min(KNOB_MAX_MS, Math.max(KNOB_MIN_MS, ms)) : null
}

export function pacer({ knob, since = Date.now(), clock = Date.now, pause = sleep, ...plan }) {
  const fixed = knobOf(knob)
  return () => pause(fixed ?? delayAfter(clock() - since, plan))
}

const HEAD_END = /\r?\n\r?\n/

const headOf = text => {
  if (!/^HTTP\/[\d.]+ \d{3}/.test(text)) return null
  const at = text.search(HEAD_END)
  return at === -1 ? text : text.slice(0, at)
}

const headerOf = (head, name) => head.match(new RegExp(`^${name}:\\s*(.+?)\\s*$`, 'im'))?.[1]

export function splitResponse(text) {
  const head = headOf(text)
  if (head === null) return { status: 0, etag: null, body: text }
  const at = text.search(HEAD_END)
  const body = at === -1 ? '' : text.slice(at).replace(HEAD_END, '')
  const status = Number(head.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1] ?? 0)
  const etag = headerOf(head, 'etag') ?? null
  return { status, etag, body }
}

export function conditionalReader(api) {
  const seen = new Map()
  return async route => {
    const known = seen.get(route)
    const r = await api(route, '-i', ...(known ? ['-H', `If-None-Match: ${known.etag}`] : []))
    const { status, etag, body } = splitResponse(r.stdout)
    if (status === 304 && known) return { ok: true, stdout: known.body, stderr: '', counted: false }
    if (!r.ok) return { ...r, stdout: body }
    if (etag) seen.set(route, { etag, body })
    return { ok: true, stdout: body, stderr: r.stderr, counted: true }
  }
}

export const LIMIT_CAP_MS = 65 * 60 * 1000
export const LIMIT_STEP_MS = 10000
export const LIMIT_STEP_CAP_MS = 2 * 60 * 1000
export const LIMIT_JITTER_MS = 3000

export const LIMIT_HORIZON_MS = 2 * 60 * 60 * 1000

const within = (ms, now) => Number.isFinite(ms) && ms > now && ms <= now + LIMIT_HORIZON_MS ? ms : null

function retryAt(value, now) {
  if (value === undefined) return undefined
  const text = value.trim()
  if (/^\d+(\.\d+)?$/.test(text)) return within(now + Number(text) * 1000, now)
  return within(Date.parse(text), now)
}

const LIMIT_WORDS = /API rate limit (already )?exceeded|secondary rate limit|rate limit(ed)? (exceeded|reached)|RATE_LIMITED/i
const LIMIT_TYPE = /"type"\s*:\s*"RATE_LIMIT(ED)?"/

export function limitOf({ ok, stdout = '', stderr = '', reset }, now = Date.now()) {
  if (ok) return null
  const head = headOf(stdout) ?? ''
  const status = Number(head.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1] ?? stderr.match(/\(HTTP (\d{3})\)/)?.[1] ?? 0)
  if (status && status !== 403 && status !== 429) return null
  const after = retryAt(headerOf(head, 'retry-after'), now)
  if (after) return { until: after }
  if (headerOf(head, 'x-ratelimit-remaining') === '0') return { until: within(Number(headerOf(head, 'x-ratelimit-reset')) * 1000, now) }
  if (status === 429 || LIMIT_WORDS.test(stderr) || LIMIT_TYPE.test(stdout)) return { until: within(reset, now) }
  return null
}

const clockTime = ms => `${new Date(ms).toISOString().slice(11, 19)}Z`

export const againAfter = until => until ? `Run the same command again after ${new Date(until + 60000).toISOString().slice(11, 16)} UTC.` : 'Run the same command again in a few minutes.'

export function limitGuard({ say, stop, clock = Date.now, pause = sleep, cap = LIMIT_CAP_MS, step = LIMIT_STEP_MS, jitter = () => Math.round(Math.random() * LIMIT_JITTER_MS) }) {
  let spent = 0
  let waits = 0
  let told = null
  let blind = 0
  const wait = async ({ until }) => {
    const now = clock()
    const known = until !== null && until > now
    const resume = known ? until : now + Math.min(LIMIT_STEP_CAP_MS, step * 2 ** blind++)
    const ms = resume - now + jitter()
    if (spent + ms > cap) {
      const why = known && spent === 0 ? `GitHub's API limit is reached until ${clockTime(until)}, past the ${Math.round(cap / 60000)} min this command waits for it` : `GitHub's API limit is still reached after ${Math.round(spent / 60000)} min of waiting in this command, and the next wait would pass ${Math.round(cap / 60000)} min`
      stop(`${why}. Stopped. Run the command again once the limit resets.`)
    }
    if (told !== resume) say(known ? `GitHub's API limit is reached. Waiting until ${clockTime(resume)}.` : `GitHub's API limit is reached, and GitHub gave no reset time. Trying again at ${clockTime(resume)}.`)
    told = resume
    spent += ms
    waits += 1
    await pause(ms)
  }
  const settled = r => {
    blind = 0
    return r
  }
  return {
    waits: () => waits,
    again: async call => {
      for (;;) {
        const r = call()
        const limit = limitOf(r, clock())
        if (!limit) return settled(r)
        await wait(limit)
      }
    },
    once: async call => {
      const r = call()
      const limit = limitOf(r, clock())
      if (!limit) return settled(r)
      await wait(limit)
      return { ...r, limited: true }
    },
    single: async call => {
      const r = call()
      const limit = limitOf(r, clock())
      return limit ? { ...r, limited: true, until: limit.until } : settled(r)
    },
  }
}
