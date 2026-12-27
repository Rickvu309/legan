import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import { FREE_FILES } from '../../../site/worker/headers.js'

const SENT = 'undici:request:create'
const SETUP = 'setup'

const isPublic = origin => {
  const { protocol, hostname } = new URL(origin)
  return protocol === 'https:' && (hostname === 'legan.app' || hostname.endsWith('.legan.app'))
}

const isFree = pathname => FREE_FILES.some(pattern => {
  const [folder, ending] = pattern.split('*')
  return pathname.startsWith(folder) && pathname.endsWith(ending)
})

export function partOf(line, now = SETUP) {
  const step = /^walk step (\d+)\b/.exec(line)
  if (step) return `step ${step[1]}`
  return /^setup\b/.test(line) ? SETUP : now
}

export function createRequestCount() {
  const sent = []
  let part = SETUP
  const add = (url, id = null) => {
    if (!/^https?:/.test(url)) return
    const { origin, pathname } = new URL(url)
    sent.push({ id, part, origin, free: isFree(pathname) })
  }
  const fromCache = id => {
    const at = sent.findLastIndex(one => one.id === id)
    if (at >= 0) sent.splice(at, 1)
  }
  const sums = counts => {
    const parts = {}
    const counted = sent.filter(one => counts(one.origin))
    for (const { part } of counted) parts[part] = (parts[part] ?? 0) + 1
    return { parts, total: counted.length, free: counted.filter(one => one.free).length }
  }
  return {
    add,
    fromCache,
    note: line => { part = partOf(line, part) },
    watchTab(cdp, tab) {
      const idOf = requestId => `${tab}/${requestId}`
      cdp.on('Network.requestWillBeSent', ({ requestId, request }) => add(request.url, idOf(requestId)))
      cdp.on('Network.requestServedFromCache', ({ requestId }) => fromCache(idOf(requestId)))
      cdp.on('Network.responseReceived', ({ requestId, response }) => {
        if (response.fromDiskCache || response.fromPrefetchCache) fromCache(idOf(requestId))
      })
    },
    watchProcess() {
      const seen = ({ request }) => add(String(request.origin))
      subscribe(SENT, seen)
      return () => unsubscribe(SENT, seen)
    },
    sums: (stack = []) => ({ public: sums(isPublic), stack: sums(origin => !isPublic(origin) && stack.includes(origin)) }),
  }
}

const listed = ({ parts, total, free }) => [
  ...Object.entries(parts).map(([part, n]) => `${part}: ${n}`),
  `total: ${total}`,
  ...(free ? [`of these ${free} are app files that start no Worker, so ${total - free} count towards the daily limit`] : []),
].join(', ')

export function requestLines(sums, isWalk) {
  return [
    ...(isWalk || sums.public.total ? [`requests to public addresses: ${listed(sums.public)}`] : []),
    ...(isWalk && sums.stack.total ? [`requests to this stack, which would be public on the live site: ${listed(sums.stack)}`] : []),
    ...(isWalk || sums.public.total ? ['not in these sums: what a runner, a mail or Telegram sends'] : []),
  ]
}
