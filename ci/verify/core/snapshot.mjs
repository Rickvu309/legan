import { SESSION_COOKIE } from './session.mjs'

export async function serverSnapshot(site, session, get = fetch) {
  const url = new URL('/api/sync/snapshot', new URL(site).origin)
  const res = await get(url, { headers: session ? { cookie: `${SESSION_COOKIE}=${session}` } : {}, redirect: 'manual' })
  if (!res.ok) return { status: res.status }
  return (await res.json()).records.filter(x => !x.deleted).map(x => ({ collection: x.collection, id: x.id, rev: x.rev, data: x.data }))
}
