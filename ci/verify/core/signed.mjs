import { readAccount, readState } from './runs.mjs'

const known = run => {
  try {
    return readState(run)
  } catch (error) {
    throw Object.assign(error, { code: 2 })
  }
}

export async function signedFetch(run, path, init = {}) {
  const state = known(run)
  const { session } = readAccount(run)
  if (!session) throw Object.assign(new Error(`run ${run} has no signed-in account yet; drive it with the sign-in step first`), { code: 2 })
  const headers = { cookie: `__Host-legan_session=${session}`, origin: state.site, ...(init.headers ?? {}) }
  return fetch(`${state.site}/api${path}`, { ...init, headers })
}

export async function liveRecords(run, collection) {
  const res = await signedFetch(run, '/sync/snapshot')
  if (res.status !== 200) throw new Error(`the server copy answered ${res.status}`)
  return (await res.json()).records.filter(r => r.collection === collection && !r.deleted)
}

export async function controlGet(run, route) {
  const state = known(run)
  return fetch(`${state.control}${route}`).then(r => r.json())
}
