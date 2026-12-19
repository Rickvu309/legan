import { slugFromName, slugShaped } from '../lib/address.js'

const TAKEN = ['kestrel-co']
const RESERVED = ['admin', 'api', 'app', 'login', 'signup']
const DEMO_WAIT = 450

const ok = (status, data) => ({ ok: true, status, data })
const refuse = (status, code, extra = {}) => ({ ok: false, status, code, retryAfter: 0, message: '', suggestion: null, ...extra })

function freeFrom(slug, taken) {
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`
}

export function createDemoBackend({ wait = DEMO_WAIT, newCode = () => String(100000 + Math.floor(Math.random() * 900000)) } = {}) {
  const listeners = new Set()
  let state
  const reset = () => {
    state = { email: '', code: null, used: [], expired: false, token: 0, account: null, workspace: null, newAccount: false, taken: new Set(TAKEN) }
    listeners.forEach(fn => fn())
  }
  reset()
  const change = changes => {
    state = { ...state, ...changes }
    listeners.forEach(fn => fn())
  }
  const answer = () => ({ account: { id: 'acct_demo', email: state.account }, workspace: state.workspace })
  const signIn = () => {
    change({ account: state.email, used: [...state.used, state.code], code: null })
    if (!state.newAccount) change({ workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })
    return ok(200, answer())
  }

  const pause = () => new Promise(done => setTimeout(done, wait))
  const auth = {
    async session() {
      await pause()
      return state.account ? ok(200, answer()) : refuse(401, 'unauthenticated')
    },
    async start(email) {
      await pause()
      const used = state.code ? [...state.used, state.code] : state.used
      change({ email: email.toLowerCase(), code: newCode(), used, expired: false, token: state.token + 1 })
      return ok(204, null)
    },
    async verify(proof) {
      await pause()
      if (proof.token) return proof.token === 'demo-' + state.token && state.code && !state.expired ? signIn() : refuse(400, 'auth_code_invalid')
      return proof.code === state.code && !state.expired && proof.email === state.email ? signIn() : refuse(400, 'auth_code_invalid')
    },
    async workspace(details) {
      await pause()
      if (!state.account) return refuse(401, 'unauthenticated')
      const slug = details.slug ?? slugFromName(details.name, state.account)
      if (!slugShaped(slug)) return refuse(400, 'slug_invalid', { message: 'Use 3 to 32 lowercase letters, numbers or hyphens, starting and ending with a letter or number.' })
      if (RESERVED.includes(slug)) return refuse(400, 'slug_reserved', { message: `legan.app/${slug} is reserved.`, suggestion: freeFrom(slug, state.taken) })
      if (state.taken.has(slug)) return refuse(409, 'slug_taken', { message: `legan.app/${slug} is taken.`, suggestion: freeFrom(slug, state.taken) })
      change({ workspace: { slug, name: details.name.trim() }, taken: new Set([...state.taken, slug]) })
      return ok(201, answer())
    },
  }

  return {
    auth,
    reset,
    get state() { return state },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    expire: () => change({ expired: true }),
    startAs: ({ newAccount }) => change({ newAccount, account: null, workspace: null }),
    google: email => {
      change({ email, account: email })
      if (!state.newAccount) change({ workspace: { slug: 'kestrel-co', name: 'Kestrel Co' } })
      return answer()
    },
  }
}
