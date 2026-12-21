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

export function pacer({ knob, since = Date.now(), clock = Date.now, pause = sleep, ...plan }) {
  const fixed = knob === undefined || knob === '' ? null : Number(knob)
  return () => pause(fixed ?? delayAfter(clock() - since, plan))
}

const HEAD_END = /\r?\n\r?\n/

export function splitResponse(text) {
  if (!/^HTTP\/[\d.]+ \d{3}/.test(text)) return { status: 0, etag: null, body: text }
  const at = text.search(HEAD_END)
  const head = at === -1 ? text : text.slice(0, at)
  const body = at === -1 ? '' : text.slice(at).replace(HEAD_END, '')
  const status = Number(head.match(/^HTTP\/[\d.]+ (\d{3})/)?.[1] ?? 0)
  const etag = head.match(/^etag:\s*(.+?)\s*$/im)?.[1] ?? null
  return { status, etag, body }
}

export function conditionalReader(api) {
  const seen = new Map()
  return route => {
    const known = seen.get(route)
    const r = api(route, '-i', ...(known ? ['-H', `If-None-Match: ${known.etag}`] : []))
    const { status, etag, body } = splitResponse(r.stdout)
    if (status === 304 && known) return { ok: true, stdout: known.body, stderr: '', counted: false }
    if (!r.ok) return { ...r, stdout: body }
    if (etag) seen.set(route, { etag, body })
    return { ok: true, stdout: body, stderr: r.stderr, counted: true }
  }
}
