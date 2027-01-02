(() => {
  const PREFIX = 'legan.drafts.'
  const LEFT = 'legan.left.'
  const TAKEN = 'legan.taken.'
  const PLACE = 'legan.place.'
  const CHOICE = 'legan.choose.last.'
  const LAST_WORKSPACE = 'legan.workspace.last.'
  const UNSENT = 'legan.unsent.'
  const REST = 'task'
  const OWNERS = [["factory",["factory","factory-chat","attempt"]]]
  const HERE = `${location.protocol}//${location.host}`
  const said = name => globalThis.document?.querySelector(`meta[name="${name}"]`)?.content.split(' ')
  const PARENTS = said('legan-other-address') ?? [`${location.protocol}//${location.host.startsWith('task.') ? location.host.slice('task.'.length) : `task.${location.host}`}`]
  const APPS = said('legan-places')
  const APP_LIVES_HERE = APPS?.some(place => place.endsWith(`=${HERE}`)) ?? false
  const NOBODY_LOGS_OUT_HERE = !!APPS && !APP_LIVES_HERE
  const MAY_HAVE_OPENED = !!said('legan-ready')
  const memories = new Map()
  const MOST_LOOKS = 8
  let looks = 0
  let wroteAt = Date.now()
  let visitor = null

  const isData = value => typeof value === 'object' && value !== null && !Array.isArray(value)
  const parsed = name => {
    try {
      return JSON.parse(localStorage.getItem(name))
    } catch {
      return null
    }
  }
  const placeOf = parts => JSON.stringify(parts)
  const memoryOf = asker => memories.get(asker) ?? memories.set(asker, { takes: asker === 'taking', seen: new Map(), handed: new Map(), looks: new Map(), exits: new Map(), earlier: new Map(), answered: new Set(), agreed: new Map() }).get(asker)
  const ownerOf = parts => (parts[0] === 'drafts' && parts[1] === 'composerDrafts' && OWNERS.find(([, words]) => words.some(word => parts[2] === word || parts[2].startsWith(`${word}:`)))?.[0]) || REST
  const belongsTo = app => parts => !app || ownerOf(parts) === app

  const STORES = ['one', 'changes', 'documents']
  const belongs = (key, account) => key === account || key.startsWith(`${account}~`)
  function draftOwner(name) {
    if (!name.startsWith(PREFIX)) return ''
    const [store, owner = ''] = name.slice(PREFIX.length).split('.')
    return STORES.includes(store) ? owner : store
  }

  const heldNames = async () => (navigator.locks?.query ? (await navigator.locks.query()).held.map(lock => lock.name) : null)
  async function locksOf(account) {
    const names = await heldNames()
    return names?.filter(name => name.startsWith(`${PREFIX}changes.`) && belongs(draftOwner(name), account) && !names.includes(`legan.visit.${name.split('.').at(-1)}`)) ?? null
  }

  const markOf = account => (/^\d{13}$/.test(localStorage.getItem(LEFT + account) ?? '') ? localStorage.getItem(LEFT + account) : null)
  const mayBeLeaving = async account => (await heldNames())?.includes(`legan.leaving.${account}`) ?? true

  const askHere = path => fetch(path, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(SESSION_WITHIN_MS) })
  async function signedInHere() {
    const res = await askHere('/api/auth/session')
    if (res.status === 200) return (await res.json())?.account?.id
    if (res.status !== 409 || (await res.json())?.error?.code !== 'workspace_needed') return null
    const list = await askHere('/api/auth/workspaces')
    return list.status === 200 ? (await list.json())?.person : null
  }

  const newTabs = (account, names, split) => names.filter(name => name.startsWith(`${NEW_TAB}${split ? 'split' : 'one'}.${account}.`)).map(name => name.split('.').at(-1))
  const switchedSince = (account, names) => newTabs(account, names, !APPS).length > 0

  async function anotherMayWrite(account) {
    const names = await heldNames()
    if (!names || Date.now() - wroteAt < QUIET_MS || switchedSince(account, names)) return true
    const prefix = `${PREFIX}changes.${account}.`
    const known = newTabs(account, names, !!APPS).filter(tab => names.includes(`${PLACE}${account}.${tab}`))
    return names.some(name => name.startsWith(prefix) && !known.includes(name.slice(prefix.length)))
  }

  const SLICES = ['issueDrafts', 'composerDrafts']
  const ownKey = (account, slice, key) => `${PREFIX}one.${account}.${slice}.${key}`
  const olderOf = account => {
    const saved = parsed(PREFIX + account)
    return isData(saved) ? saved : {}
  }

  function printOf(value) {
    const text = JSON.stringify(value)
    let [a, b] = [7, 11]
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 2654435761)
      b = Math.imul(b ^ text.charCodeAt(i), 1597334677)
    }
    return `${text.length}.${a >>> 0}.${b >>> 0}`
  }

  const isOwn = (saved, slice) => isData(saved) && Object.keys(saved).every(name => name === slice || name === 'over') && (saved[slice] === undefined || isData(saved[slice]))

  function draftsOf(account) {
    const all = new Map(Object.entries(olderOf(account)).flatMap(([slice, drafts]) => (SLICES.includes(slice) && isData(drafts) ? Object.entries(drafts).map(([key, value]) => [ownKey(account, slice, key), { parts: ['drafts', slice, key], value }]) : [])))
    for (const name of Object.keys(localStorage)) for (const slice of SLICES) {
      const prefix = ownKey(account, slice, '')
      if (!name.startsWith(prefix)) continue
      const saved = parsed(name)
      const key = name.slice(prefix.length)
      const older = all.get(name)
      if (!isOwn(saved, slice) || (older && saved.over !== printOf(older.value))) continue
      const value = saved[slice]?.[key]
      if (value === undefined) all.delete(name)
      else all.set(name, { parts: ['drafts', slice, key], value })
    }
    return [...all.values()]
  }

  function documentsOf(account) {
    const shared = `${PREFIX}documents.${account}`
    return Object.keys(localStorage).filter(name => name === shared || name.startsWith(`${shared}.`)).flatMap(name => {
      const saved = parsed(name)
      const tab = name.slice(shared.length + 1)
      return isData(saved) ? Object.entries(saved).map(([slot, value]) => ({ parts: ['documents', slot, ...(tab ? [tab] : [])], value })) : []
    })
  }

  function changesOf(account, open) {
    const prefix = `${PREFIX}changes.${account}.`
    return Object.keys(localStorage).filter(name => name.startsWith(prefix) && !open.includes(name)).flatMap(name => {
      const saved = parsed(name)
      return (changesIn(saved) ?? []).filter(change => typeof change?.id === 'string').map(value => ({ parts: ['changes', name.slice(prefix.length), value.id], value }))
    })
  }

  function listed(account, open, wanted = () => true) {
    return [...draftsOf(account), ...(open?.length === 0 ? documentsOf(account) : []), ...(open ? changesOf(account, open) : [])].filter(({ parts }) => wanted(parts)).map(({ parts, value }) => ({ place: placeOf(parts), value: JSON.stringify(value) }))
  }

  const EMPTY = /^(?:null|"\s*"|"\[\]")$/
  const changesIn = saved => (isData(saved) && saved.format === 1 && Array.isArray(saved.changes) ? saved.changes : null)

  const isBare = value => value === null || (Array.isArray(value) ? !value.length : isData(value) ? Object.entries(value).every(([name, part]) => name === 'over' || name === 'format' || isBare(part)) : EMPTY.test(JSON.stringify(value)))
  const joinedNames = account => Object.keys(localStorage).filter(name => draftOwner(name).startsWith(`${account}~`))
  const holdsText = name => !isData(parsed(name)) || !isBare(parsed(name))

  function unreadable(account, exact = false) {
    const one = ownKey(account, '', '').slice(0, -1)
    const documents = `${PREFIX}documents.${account}`
    const part = (name, value, rest) => ({ place: placeOf(['unread', name, ...(rest === undefined ? [] : [rest])]), print: exact ? JSON.stringify(value) : printOf(value) })
    const joined = joinedNames(account).filter(holdsText).map(name => part(name, localStorage.getItem(name)))
    return joined.concat(Object.keys(localStorage).filter(name => name.startsWith(PREFIX)).flatMap(name => {
      const saved = parsed(name)
      const whole = [part(name, localStorage.getItem(name))]
      if (name === PREFIX + account) return isData(saved) ? Object.entries(saved).filter(([slice, drafts]) => !SLICES.includes(slice) || !isData(drafts)).map(([slice, drafts]) => part(name, drafts, slice)) : whole
      if (name.startsWith(one)) {
        const slice = SLICES.find(slice => name.startsWith(ownKey(account, slice, '')))
        return !slice || !isOwn(saved, slice) ? whole : []
      }
      if (name === documents || name.startsWith(`${documents}.`)) return isData(saved) ? [] : whole
      if (name.startsWith(`${PREFIX}changes.${account}.`)) return changesIn(saved)?.filter(change => typeof change?.id !== 'string').map(change => part(name, change, printOf(change))) ?? whole
      const [store, owner] = name.slice(PREFIX.length).split('.')
      return owner === account && !STORES.includes(store) ? whole : []
    }))
  }

  const isBeyond = account => Object.keys(localStorage).some(name => {
    if (!name.startsWith(PREFIX) || name === PREFIX + account) return false
    const parts = name.slice(PREFIX.length).split('.')
    return !STORES.includes(parts[0]) && parts[1] !== account && parts.includes(account)
  })

  const tellUnread = (account, handed) => {
    const found = unreadable(account)
    for (const { place, print } of unreadable(account, true)) handed.set(`${account}\n${place}`, print)
    const beyond = isBeyond(account)
    return found.length || beyond ? { unread: true, unreadable: found, beyond } : {}
  }

  const isLeft = account => unreadable(account).length > 0 || listed(account, []).some(({ value }) => !EMPTY.test(value))

  const heldBack = (account, open, wanted) => (open?.length === 0 || !wanted(['documents']) ? [] : [...new Set([
    ...documentsOf(account).map(({ parts }) => `held:document:${parts[1].split('\n')[0]}`),
    ...Object.keys(localStorage).filter(name => name.startsWith(`${PREFIX}changes.${account}.`) && (!open || open.includes(name)) && parsed(name)?.changes?.length > 0).map(name => `held:${name}`),
  ])])

  const put = (name, value, empty) => (empty ? localStorage.removeItem(name) : localStorage.setItem(name, JSON.stringify(value)))

  function drop(account, place) {
    const [store, a, b] = JSON.parse(place)
    if (store === 'unread') {
      const saved = parsed(a)
      if (b === undefined) localStorage.removeItem(a)
      else if (a === PREFIX + account) {
        delete saved[b]
        put(a, saved, Object.values(saved).every(drafts => isData(drafts) && !Object.keys(drafts).length))
      } else {
        const changes = saved.changes.filter(change => printOf(change) !== b)
        put(a, { ...saved, changes }, !changes.length)
      }
      return
    }
    if (store === 'drafts') {
      const saved = olderOf(account)
      if (saved[a]?.[b] !== undefined) {
        delete saved[a][b]
        put(PREFIX + account, saved, Object.values(saved).every(drafts => isData(drafts) && !Object.keys(drafts).length))
      }
      const own = ownKey(account, a, b)
      if (localStorage.getItem(own) !== null && isOwn(parsed(own), a)) localStorage.removeItem(own)
    } else if (store === 'documents') {
      const name = `${PREFIX}documents.${account}${b ? `.${b}` : ''}`
      const saved = parsed(name)
      delete saved[a]
      put(name, saved, !Object.keys(saved).length)
    } else {
      const name = `${PREFIX}changes.${account}.${a}`
      const saved = parsed(name)
      const changes = saved.changes.filter(change => change?.id !== b)
      put(name, { ...saved, changes }, !changes.length)
    }
  }

  const forgetWorkspace = account => new Promise((resolve, reject) => {
    const asked = indexedDB.open('legan-sync', 1)
    asked.onupgradeneeded = () => asked.result.createObjectStore('snapshots')
    asked.onerror = reject
    asked.onsuccess = () => {
      const db = asked.result
      const work = db.transaction('snapshots', 'readwrite')
      const copies = work.objectStore('snapshots')
      if (account === undefined) copies.clear()
      else {
        const all = copies.getAllKeys()
        all.onsuccess = () => {
          for (const key of all.result) if (key === '\u0000last' || belongs(key, account)) copies.delete(key)
        }
      }
      work.oncomplete = () => {
        db.close()
        resolve()
      }
      work.onabort = reject
    }
  })

  async function forgetCopyOf(account) {
    for (let tries = 0; tries < COPY_TRIES && (await locksOf(account))?.length !== 0; tries++) await new Promise(resolve => setTimeout(resolve, COPY_AGAIN_MS))
    await forgetWorkspace(account)
  }

  const NEW_TAB = 'legan.new.'
  const COPY_AGAIN_MS = 100
  const COPY_TRIES = 10
  const AGAIN_MS = 1000
  const QUIET_MS = 2000
  const SESSION_WITHIN_MS = 5000
  const TRIES = 300
  const later = () => new Promise(resolve => setTimeout(resolve))
  const writing = work => (navigator.locks?.request ? navigator.locks.request('legan.text', async () => {
    await later()
    const done = await work()
    await later()
    return done
  }) : work())

  const nowThere = account => new Map([...listed(account, []).map(({ place, value }) => [place, value]), ...unreadable(account, true).map(({ place, print }) => [place, print])])

  function remove(account, places, handed) {
    const now = nowThere(account)
    const gone = places.filter(place => handed.has(`${account}\n${place}`) && handed.get(`${account}\n${place}`) === now.get(place))
    for (const place of gone) drop(account, place)
    for (const name of gone.length ? Object.keys(localStorage) : []) {
      if (name !== TAKEN + account && !['@', '\n'].some(next => name.startsWith(TAKEN + account + next))) continue
      const [notes, place] = name.split(/\n([^]*)/)
      if (place !== undefined && gone.includes(place) && !parsed(notes)?.[place]) localStorage.removeItem(name)
      const taken = place === undefined ? parsed(name) : null
      if (!isData(taken)) continue
      if (name === TAKEN + account) {
        for (const place of gone) delete taken[place]
        put(name, taken, !Object.keys(taken).length)
      } else for (const place of gone) if (place in taken) localStorage.setItem(`${name}\n${place}`, 'null')
    }
    return gone
  }

  const removeQuietly = (account, places, handed) => writing(async () => ((await anotherMayWrite(account)) ? [] : remove(account, places, handed)))

  const lies = (account, place, handed) => listed(account, []).some(item => item.place === place && item.value === handed.get(`${account}\n${place}`))

  async function removeLater(account, places, handed, going) {
    const isRunning = going.has(account)
    const waiting = going.get(account) ?? new Map()
    for (const place of places) if (!waiting.has(place) || !lies(account, place, waiting.get(place))) waiting.set(place, handed)
    going.set(account, waiting)
    if (isRunning) return
    for (let tries = 0; tries < TRIES && waiting.size; tries++) {
      await new Promise(resolve => setTimeout(resolve, AGAIN_MS))
      if (switchedSince(account, (await heldNames()) ?? [])) break
      for (const [place, handed] of waiting) if (!lies(account, place, handed)) waiting.delete(place)
      for (const handed of new Set(waiting.values())) {
        const agreed = [...waiting.keys()].filter(place => waiting.get(place) === handed)
        for (const place of await removeQuietly(account, agreed, handed)) if (waiting.get(place) === handed) waiting.delete(place)
      }
    }
    going.delete(account)
  }

  function forgetPersonal(account) {
    for (const name of Object.keys(localStorage)) if (name === CHOICE + account || name === LAST_WORKSPACE + account || name.startsWith(`${UNSENT}${account}.`)) localStorage.removeItem(name)
  }

  function wipe(account) {
    forgetPersonal(account)
    for (const name of Object.keys(localStorage)) if (belongs(draftOwner(name), account)) localStorage.removeItem(name)
  }

  async function sweep(account) {
    for (const mark of Object.keys(localStorage).filter(name => name.startsWith(LEFT))) {
      const other = mark.slice(LEFT.length)
      if (other === account || (await locksOf(other))?.length !== 0) continue
      wipe(other)
    }
  }

  function visit(account, tab, origin) {
    visitor?.leave()
    const channel = new BroadcastChannel(`legan.tabs.${account}`)
    const locks = new Map()
    const say = message => parent.postMessage(message, origin)
    channel.onmessage = ({ data }) => { if (data?.type === 'left' && data.to === tab) say({ type: 'heard', message: data }) }
    const hold = (id, name, options) => {
      const waiting = new AbortController()
      locks.set(id, () => waiting.abort())
      navigator.locks.request(name, options.steal ? { steal: true } : { mode: options.mode, signal: waiting.signal }, () => new Promise(free => {
        if (!locks.has(id)) return free()
        locks.set(id, free)
        say({ type: 'locked', lock: id })
      })).catch(() => {}).finally(() => {
        if (locks.delete(id)) say({ type: 'unlocked', lock: id })
      })
    }
    const free = id => {
      const now = locks.get(id)
      locks.delete(id)
      now?.()
    }
    visitor = { account, hold, free, post: message => channel.postMessage({ ...message, from: tab }), leave() {
      channel.close()
      for (const id of [...locks.keys()]) free(id)
      visitor = null
    } }
    hold('here', `${NEW_TAB}split.${account}.${tab}`, {})
    hold('visit', `legan.visit.${tab}`, {})
    hold('tab', `${PREFIX}changes.${account}.${tab}`, {})
  }

  function recordOf(key, value) {
    const [store, slot] = JSON.parse(key.slice(key.indexOf('\n') + 1))
    if (store === 'documents') return `documents\n${slot.split('\n')[0]}`
    if (store !== 'changes') return null
    const { collection, record } = JSON.parse(value)
    return `${collection}\n${record}`
  }

  function addSeen({ values, records }, handed) {
    const before = new Set(records)
    for (const [key, value] of handed) {
      const record = recordOf(key, value)
      if (!values.has(key)) values.set(key, before.has(record) ? null : value)
      else if (values.get(key) !== value) values.set(key, null)
      if (record !== null) records.add(record)
    }
  }

  function snapshot(account, drafts, memory, store) {
    const handed = new Map(drafts.map(({ place, value }) => [`${account}\n${place}`, value]))
    const unread = tellUnread(account, handed)
    for (const [key, value] of handed) memory.handed.set(key, value)
    const isFirst = memory.answered.delete(account)
    if (isFirst || !memory.seen.has(account)) memory.seen.set(account, { values: new Map(), records: new Set() })
    addSeen(memory.seen.get(account), handed)
    const prior = isFirst ? undefined : memory.earlier.get(account)
    const matches = prior === undefined || (prior && prior.size === handed.size && [...prior].every(([key, value]) => handed.get(key) === value))
    memory.earlier.set(account, matches ? handed : null)
    store.set(++looks, { account, handed })
    if (store.size > MOST_LOOKS) store.delete(store.keys().next().value)
    return { drafts, look: looks, ...unread }
  }

  function consent(memory, account, look) {
    if (look === undefined) return memory.takes ? memory.seen.get(account)?.values : memory.earlier.get(account)
    const seen = memory.exits.get(look) ?? memory.looks.get(look)
    return seen?.account === account ? seen.handed : null
  }

  const VISITS = {
    async visit({ account, tab }, _memory, origin) {
      if (!navigator.locks || typeof tab !== 'string' || !/^[\d-]+$/.test(tab)) return null
      if (!APP_LIVES_HERE && !(await locksOf(account))?.length) return null
      visit(account, tab, origin)
      return { held: await locksOf(account) }
    },
    async held({ account }) {
      return { held: await locksOf(account) }
    },
    async tell({ message }) {
      if (isData(message)) visitor.post(message)
      return {}
    },
    async lock({ account, lock, name, mode, steal }) {
      if (typeof lock !== 'string' || !(name === `legan.leaving.${account}` || String(name).startsWith(`${PREFIX}changes.${account}.`))) return null
      visitor.hold(lock, name, { mode: mode === 'shared' ? 'shared' : 'exclusive', steal: steal === true })
      return {}
    },
    async unlock({ lock }) {
      visitor.free(lock)
      return {}
    },
    async all({ account }, memory) {
      return snapshot(account, listed(account, []), memory, memory.exits)
    },
    async mark({ account, on, places = [], look }, memory) {
      if (on === false) { localStorage.removeItem(LEFT + account); return { left: isLeft(account) } }
      const handed = consent(memory, account, look)
      if (!handed) return { left: true }
      const unnamed = [...nowThere(account)].some(([place, value]) => !places.includes(place) || handed.get(`${account}\n${place}`) !== value)
      if (on === true && !unnamed) localStorage.setItem(LEFT + account, String(Date.now()))
      else if (on !== true && unnamed) localStorage.removeItem(LEFT + account)
      return { left: localStorage.getItem(LEFT + account) === null && isLeft(account) }
    },
    async leave() {
      visitor.leave()
      return {}
    },
  }

  const ANSWERS = {
    async list({ account, app }, memory) {
      const left = localStorage.getItem(LEFT + account)
      const givenUp = NOBODY_LOGS_OUT_HERE && left !== null && left !== '1'
      if ((APP_LIVES_HERE && left !== null) || (givenUp && (await locksOf(account))?.length !== 0)) return { drafts: [], held: [] }
      if (givenUp && !MAY_HAVE_OPENED) wipe(account)
      if (!APP_LIVES_HERE) localStorage.removeItem(LEFT + account)
      if (!NOBODY_LOGS_OUT_HERE) await sweep(account)
      const open = await locksOf(account)
      const wanted = belongsTo(app)
      const drafts = listed(account, open, wanted)
      return { ...snapshot(account, drafts, memory, memory.looks), held: heldBack(account, open, wanted) }
    },
    async 'came-back'({ account }) {
      const mark = markOf(account)
      if (!APP_LIVES_HERE || mark === null || (await mayBeLeaving(account)) || (await signedInHere()) !== account) return {}
      if (!(await mayBeLeaving(account)) && markOf(account) === mark) localStorage.removeItem(LEFT + account)
      return {}
    },
    async confirm({ account, places, look }, memory) {
      const handed = look === undefined ? new Map(memory.handed) : memory.looks.get(look)?.handed ?? new Map()
      memory.looks.delete(look)
      const gone = await removeQuietly(account, places, handed)
      const later = places.filter(place => !gone.includes(place))
      if (later.length) void removeLater(account, later, handed, memory.agreed)
      if (!APP_LIVES_HERE && (await locksOf(account))?.length === 0) await forgetWorkspace().catch(() => {})
      return { gone }
    },
    async forget({ account, places, look }, memory) {
      const handed = consent(memory, account, look)
      if (!handed && (look !== undefined || places?.length !== 0)) return { gone: [], left: true }
      if (look === undefined) memory.answered.add(account)
      forgetPersonal(account)
      for (const name of joinedNames(account)) if (!holdsText(name)) localStorage.removeItem(name)
      const marks = !APPS && look === undefined
      const mark = () => localStorage.setItem(LEFT + account, '1')
      if (marks && !memory.takes) mark()
      const gone = await writing(() => {
        const removed = remove(account, places ?? [...handed.keys()].filter(key => key.startsWith(`${account}\n`)).map(key => key.slice(account.length + 1)).filter(place => JSON.parse(place)[0] !== 'unread'), handed)
        if (marks && memory.takes && !isLeft(account)) mark()
        return removed
      })
      if (APP_LIVES_HERE) await forgetCopyOf(account).catch(() => {})
      else if (look === undefined || (await locksOf(account))?.length === 0) await forgetWorkspace().catch(() => {})
      return { gone, left: isLeft(account) }
    },
  }

  addEventListener('storage', event => {
    if (event.key === null || event.key.startsWith(PREFIX)) wroteAt = Date.now()
  })
  addEventListener('message', async event => {
    if (parent === window || event.source !== parent || !PARENTS.includes(event.origin)) return
    const ask = event.data
    if (!isData(ask) || !(Object.hasOwn(ANSWERS, ask.type) || Object.hasOwn(VISITS, ask.type)) || typeof ask.id !== 'string' || typeof ask.account !== 'string' || !/^[\w-]+$/.test(ask.account)) return
    if (ask.app !== undefined && !(typeof ask.app === 'string' && /^[a-z-]*$/.test(ask.app))) return
    if ((ask.type === 'confirm' || ask.places !== undefined) && !(Array.isArray(ask.places) && ask.places.every(place => typeof place === 'string'))) return
    if (ask.asker !== undefined && !(typeof ask.asker === 'string' && /^[a-z]*$/.test(ask.asker))) return
    if (ask.look !== undefined && !Number.isSafeInteger(ask.look)) return
    const memory = memoryOf(ask.asker ?? '')
    let answer = null
    try {
      if (ANSWERS[ask.type]) answer = await ANSWERS[ask.type](ask, memory)
      else if (ask.type === 'visit' || visitor?.account === ask.account) answer = await VISITS[ask.type](ask, memory, event.origin)
    } catch {}
    parent.postMessage({ type: 'answer', id: ask.id, answer }, event.origin)
  })
  if (parent !== window) parent.postMessage({ type: 'ready', apart: true }, '*')
})()
