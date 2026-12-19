import { setTimeout as sleep } from 'node:timers/promises'

export const FAST_MS = 2000
export const RAMP = 10

export function delayAfter(waited, { every, fast = FAST_MS, quiet = 0 }) {
  if (waited < quiet) return quiet - waited
  return Math.round(Math.min(every, Math.max(Math.min(fast, every), (waited - quiet) / RAMP)))
}

export function pacer({ every, knob, fast, quiet, since = Date.now(), clock = Date.now, pause = sleep }) {
  const fixed = knob === undefined || knob === '' ? null : Number(knob)
  return () => pause(fixed ?? delayAfter(clock() - since, { every, fast, quiet }))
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
