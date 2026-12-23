(() => {
  const PREFIX = 'legan.drafts.'
  const LEFT = 'legan.left.'
  const OTHER = location.host.startsWith('task.') ? location.host.slice('task.'.length) : `task.${location.host}`
  const PARENT = `${location.protocol}//${OTHER}`
  const handed = new Map()

  const isData = value => typeof value === 'object' && value !== null && !Array.isArray(value)
  const parsed = name => {
    try {
      return JSON.parse(localStorage.getItem(name))
    } catch {
      return null
    }
  }
  const placeOf = parts => JSON.stringify(parts)

  const locksOf = async account => {
    if (!navigator.locks?.query) return null
    const { held } = await navigator.locks.query()
    return held.map(lock => lock.name).filter(name => name.startsWith(`${PREFIX}changes.${account}.`))
  }

  function draftsOf(account) {
    const saved = parsed(PREFIX + account)
    return isData(saved) ? Object.entries(saved).flatMap(([slice, drafts]) => (isData(drafts) ? Object.entries(drafts).map(([key, value]) => ({ parts: ['drafts', slice, key], value })) : [])) : []
  }

  function documentsOf(account) {
    const saved = parsed(`${PREFIX}documents.${account}`)
    return isData(saved) ? Object.entries(saved).map(([slot, value]) => ({ parts: ['documents', slot], value })) : []
  }

  function changesOf(account, open) {
    const prefix = `${PREFIX}changes.${account}.`
    return Object.keys(localStorage).filter(name => name.startsWith(prefix) && !open.includes(name)).flatMap(name => {
      const saved = parsed(name)
      return isData(saved) && saved.format === 1 && Array.isArray(saved.changes) ? saved.changes.filter(change => typeof change?.id === 'string').map(value => ({ parts: ['changes', name.slice(prefix.length), value.id], value })) : []
    })
  }

  function listed(account, open) {
    return [...draftsOf(account), ...(open?.length === 0 ? documentsOf(account) : []), ...(open ? changesOf(account, open) : [])].map(({ parts, value }) => ({ place: placeOf(parts), value: JSON.stringify(value) }))
  }

  const heldBack = (account, open) => (open?.length === 0 ? [] : [...new Set([
    ...documentsOf(account).map(({ parts }) => `held:document:${parts[1].split('\n')[0]}`),
    ...Object.keys(localStorage).filter(name => name.startsWith(`${PREFIX}changes.${account}.`) && (!open || open.includes(name)) && parsed(name)?.changes?.length > 0).map(name => `held:${name}`),
  ])])

  const put = (name, value, empty) => (empty ? localStorage.removeItem(name) : localStorage.setItem(name, JSON.stringify(value)))

  function drop(account, place) {
    const [store, a, b] = JSON.parse(place)
    if (store === 'drafts') {
      const saved = parsed(PREFIX + account)
      delete saved[a][b]
      put(PREFIX + account, saved, Object.values(saved).every(drafts => isData(drafts) && !Object.keys(drafts).length))
    } else if (store === 'documents') {
      const saved = parsed(`${PREFIX}documents.${account}`)
      delete saved[a]
      put(`${PREFIX}documents.${account}`, saved, !Object.keys(saved).length)
    } else {
      const name = `${PREFIX}changes.${account}.${a}`
      const saved = parsed(name)
      const changes = saved.changes.filter(change => change?.id !== b)
      put(name, { ...saved, changes }, !changes.length)
    }
  }

  const forgetWorkspace = () => new Promise((resolve, reject) => {
    const asked = indexedDB.open('legan-sync', 1)
    asked.onupgradeneeded = () => asked.result.createObjectStore('snapshots')
    asked.onerror = reject
    asked.onsuccess = () => {
      const db = asked.result
      const work = db.transaction('snapshots', 'readwrite')
      work.objectStore('snapshots').clear()
      work.oncomplete = () => {
        db.close()
        resolve()
      }
      work.onabort = reject
    }
  })

  function remove(account, places) {
    const now = new Map(listed(account, []).map(({ place, value }) => [place, value]))
    const gone = places.filter(place => handed.has(`${account}\n${place}`) && handed.get(`${account}\n${place}`) === now.get(place))
    for (const place of gone) drop(account, place)
    const name = `legan.taken.${account}`
    const taken = parsed(name)
    if (isData(taken) && gone.length) {
      for (const place of gone) delete taken[place]
      put(name, taken, !Object.keys(taken).length)
    }
    return gone
  }

  async function sweep(account) {
    for (const mark of Object.keys(localStorage).filter(name => name.startsWith(LEFT))) {
      const other = mark.slice(LEFT.length)
      if (other === account || (await locksOf(other))?.length !== 0) continue
      const own = [PREFIX + other, `${PREFIX}documents.${other}`]
      for (const name of Object.keys(localStorage)) if (own.includes(name) || name.startsWith(`${PREFIX}changes.${other}.`)) localStorage.removeItem(name)
    }
  }

  const ANSWERS = {
    async list({ account }) {
      localStorage.removeItem(LEFT + account)
      await sweep(account)
      const open = await locksOf(account)
      const drafts = listed(account, open)
      for (const { place, value } of drafts) handed.set(`${account}\n${place}`, value)
      return { drafts, held: heldBack(account, open) }
    },
    async confirm({ account, places }) {
      const gone = remove(account, places)
      if ((await locksOf(account))?.length === 0) await forgetWorkspace().catch(() => {})
      return { gone }
    },
    async forget({ account }) {
      localStorage.setItem(LEFT + account, '1')
      const gone = remove(account, [...handed.keys()].filter(key => key.startsWith(`${account}\n`)).map(key => key.slice(account.length + 1)))
      await forgetWorkspace().catch(() => {})
      return { gone }
    },
  }

  addEventListener('message', async event => {
    if (parent === window || event.source !== parent || event.origin !== PARENT) return
    const ask = event.data
    if (!isData(ask) || !Object.hasOwn(ANSWERS, ask.type) || typeof ask.id !== 'string' || typeof ask.account !== 'string' || !/^[\w-]+$/.test(ask.account)) return
    if (ask.type === 'confirm' && !(Array.isArray(ask.places) && ask.places.every(place => typeof place === 'string'))) return
    let answer = null
    try {
      answer = await ANSWERS[ask.type](ask)
    } catch {}
    parent.postMessage({ type: 'answer', id: ask.id, answer }, PARENT)
  })
  if (parent !== window) parent.postMessage({ type: 'ready' }, PARENT)
})()
