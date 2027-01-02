import { cookieHeader } from './session.mjs'

const ask = (site, session, path, get, headers = {}) => get(new URL(path, new URL(site).origin), { headers: { ...(session ? { cookie: cookieHeader(session) } : {}), ...headers }, redirect: 'manual' })

export const workspaceSlug = (site, at) => {
  const page = URL.canParse(at ?? '') ? new URL(at) : null
  return page?.origin === new URL(site).origin ? page.pathname.split('/')[1] : ''
}

export async function workspaceAt(site, session, at, get = fetch) {
  const slug = workspaceSlug(site, at)
  if (!session || !slug) return null
  const res = await ask(site, session, '/api/auth/workspaces', get).catch(() => null)
  const list = res?.status === 200 ? (await res.json().catch(() => null))?.workspaces : null
  if (!Array.isArray(list) || list.length < 2) return null
  return list.find(place => place.slug === slug || place.oldSlugs?.includes(slug))?.id ?? null
}

export async function serverSnapshot(site, session, { workspace = null, get = fetch } = {}) {
  const res = await ask(site, session, '/api/sync/snapshot', get, workspace ? { 'x-legan-workspace': workspace } : {})
  if (!res.ok) return { status: res.status }
  return (await res.json()).records.filter(x => !x.deleted).map(x => ({ collection: x.collection, id: x.id, rev: x.rev, data: x.data }))
}
