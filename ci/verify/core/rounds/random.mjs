import { Browser } from './harness.ts'
const [,, side='head', from='0', count='200', mode='plain'] = process.argv
const TASK='https://task.legan.test', FACTORY='https://factory.legan.test'
const rng = seed => { let a = (seed*2654435761)>>>0; return () => { a|=0; a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296 } }
const KEYS = { [TASK]: ['comment:', 'session:'], [FACTORY]: ['factory:comment:requirement:', 'factory-chat:', 'attempt:', ...(mode === 'reply' ? ['session:'] : [])] }
const why = {}; const all = []
async function round(seed) {
  const r = rng(seed); const pick = xs => xs[Math.floor(r()*xs.length)]; const chance = p => r() < p
  const b = new Browser(side); b.tags = { 'legan-places': `factory=${FACTORY} task=${TASK}` }
  const code = b.code; const old = code.replace('/head/', '/base/').replace('/new/', '/main/')
  const oldApp = mode === 'old' ? pick([TASK, FACTORY]) : null
  const log = []; const note = (...x) => log.push([b.clock.now, ...x].join(' '))
  const texts = []; const sessions = []; let n = 0
  const slow = chance(.4) ? pick([200, 1500, 4000]) : 0
  let first; let failSaves = chance(.25), outHow = first = pick(['ok','ok','ok','slow','refused','cut','lost'])
  b.net = path => {
    if (path === '/auth/sign-out') return outHow === 'slow' ? { before: 1500, after: 500 } : outHow === 'refused' ? { fail: 'refused', after: 300 } : outHow === 'cut' ? { fail: 'cut' } : outHow === 'lost' ? { fail: 'answer lost' } : null
    if (/save|mutations|slides/.test(path)) return failSaves ? { fail: 'cut' } : slow ? { before: slow } : null
    return null
  }
  const open = async origin => { b.code = origin === oldApp && chance(.8) ? old : code; const p = await b.open(origin); p.old = b.code === old && old !== code; b.code = code;  p.app = origin === TASK ? 'task' : 'factory'; p.runs = []; note('open', p.id, p.app); return p }
  const device = o => [...b.at(o).storage].filter(([k]) => k.startsWith('legan.drafts.'))
  const onDevice = t => [TASK, FACTORY].some(o => device(o).some(([k, v]) => k.includes(t.account) && v.includes(t.token)))
  const live = () => b.pages.filter(p => p.kind === 'app' && !p.closed)
  const awake = () => live().filter(p => !p.frozen && p.started)
  const mark = (p, kind, token, key) => texts.push({ page: p, app: p.app, account: p.account || b.account, token, kind, key, id: kind === 'message' ? key : kind === 'slide' ? 's' : 'd', slice: kind === 'message' ? 'unsent' : 'documents' })
  const type = p => {
    const token = `T${seed}x${++n}`; const kind = p.app === 'factory' || chance(.6) ? 'message' : pick(['document', 'title', 'slide'])
    if (kind === 'message') {
      if (p.leaving || !p.started) return
      const key = pick(KEYS[p.origin]) + token
      p.store.update(s => ({ composerDrafts: { ...s.composerDrafts, [key]: token } })); mark(p, kind, token, key); note('type', p.id, key); return
    }
    if (p.type(kind, token)) { mark(p, kind, token); note('type', p.id, kind, token) }
  }
  const more = p => { const mine = texts.filter(t => t.page === p && t.kind === 'message' && !t.over); if (!mine.length || p.leaving) return; const t = pick(mine); const now = p.store.getState().composerDrafts[t.key]; if (now === undefined) return; if (chance(.3)) { p.store.update(s => { const c = { ...s.composerDrafts }; delete c[t.key]; return { composerDrafts: c } }); for (const u of texts) if (u.key === t.key && u.page.origin === t.page.origin) u.over = true; note('sent', p.id, t.key) } else { const token = `T${seed}x${++n}`; p.store.update(s => ({ composerDrafts: { ...s.composerDrafts, [t.key]: now + token } })); mark(p, 'message', token, t.key); note('more', p.id, t.key) } }
  const excuse = (p, ran) => { for (const t of texts) if (t.page === p && !b.saved(t.token) && (t.kind !== 'message' || !ran && !onDevice(t))) t.excused = true }
  const logOut = p => { note('logout', p.id); const one = { page: p, done: false }; p.runs.push(one); p.logOut().then(v => { one.done = true; one.gone = v; note('logout answered', p.id, v) }, e => { one.done = true; note('threw', e.message) }) }
  const asking = () => awake().filter(p => p.runs.some(x => !x.done) && p.leaving && p.leaving.state !== 'saving')
  const lose = p => { if (p.leaving.state === 'offline') return stay(p); const items = p.leaving.left; note('lose', p.id, JSON.stringify(items.map(i => [i.app, i.collection, i.id])));
    for (const t of texts) if (t.account === (p.account || b.account) && items.some(i => (i.app ?? p.app) === t.app && (i.collection === 'tabs' || i.collection === t.slice && i.id === t.id) || i.collection === 'other-address' && (t.key && i.id.includes(t.key) || i.id.startsWith('held')))) t.allowed = true
    p.remote.signOut('lose').catch(() => {}) }
  const stay = p => { note('stay', p.id); p.remote.signOut('stay').catch(() => {}) }
  for (const o of [TASK, FACTORY]) for (let i = 0, c = pick([1,1,2]); i < c; i++) await open(o)
  await b.clock.run(pick([1500, 4000]))
  const other = chance(.15); let again = 0
  for (let i = 0, steps = 6 + Math.floor(r()*14); i < steps; i++) {
    const ps = awake(); const p = ps.length ? pick(ps) : null; const x = r()
    if (p && x < .38) type(p)
    else if (p && x < .45) more(p)
    else if (p && x < .60) { if (!p.old) logOut(p) }
    else if (x < .72 && asking().length) (chance(.55) ? lose : stay)(pick(asking()))
    else if (p && x < .76) { const ran = chance(.7); note(ran ? 'close' : 'crash', p.id); excuse(p, ran); p.close(ran) }
    else if (x < .80 && live().length < 6 && !b.over) await open(pick([TASK, FACTORY]))
    else if (p && x < .83 && !b.over) { note('reload', p.id); const { origin } = p; excuse(p, true); p.close(); await open(origin) }
    else if (p && x < .88) { note('freeze', p.id); p.freeze(true, chance(.5)); p.slept = true }
    else if (x < .93) { const f = live().filter(q => q.frozen); if (f.length) { const q = pick(f); note('thaw', q.id); q.freeze(false) } }
    else if (x < .95) failSaves = !failSaves
    else if (x < .97) outHow = 'ok'
    else if (b.over && !again) { again++; const who = other ? 'acct_2' : 'acct_1'; note('sign in', who); b.signInAgain(who); await open(pick([TASK, FACTORY])) }
    await b.clock.run(pick([1, 20, 100, 400, 1200, 1200, 3000, chance(.2) ? 14000 : 600]))
  }
  note('--- end'); outHow = 'ok'
  for (const q of live()) if (q.frozen) { note('thaw', q.id); q.freeze(false) }
  await b.clock.run(8000)
  for (let k = 0; k < 4 && asking().length; k++) { for (const p of asking()) if (p.leaving) (k > 1 || chance(.7) ? lose : stay)(p); await b.clock.run(9000) }
  await b.clock.run(45000)
  const bad = []
  for (const t of texts) if (!t.over && !t.allowed && !t.excused && !(t.kind !== 'message' && live().includes(t.page)) && !b.saved(t.token) && !onDevice(t) && !live().some(p => p.account === t.account && (p.shows(t.token) || JSON.stringify(p.store.getState().documents).includes(t.token)))) bad.push(`LOST ${t.kind} ${t.token} of ${t.app} ${t.page.id}${t.page.slept ? ' slept' : ''}`)
  for (const p of live()) {
    if (p.runs.some(x => !x.done) && !(p.leaving && p.leaving.state !== 'saving')) bad.push(`STUCK run ${p.id}`)
    if (p.leaving && p.leaving.state === 'saving') bad.push(`COVERED ${p.id}`)
    if (b.over || p.account !== b.account) bad.push(`READABLE ${first === 'lost' ? 'answer-lost' : p.old ? 'old' : ''}${p.slept ? ' slept' : ''}`)
  }
  const done = b.pages.some(p => p.path === '/logout')
  if (done) for (const o of [TASK, FACTORY]) { const acc = 'acct_1'; if (b.account === acc && again) continue; const l = device(o).filter(([k]) => k.includes(acc)); const allText = texts.filter(t => l.some(([, v]) => v.includes(t.token)));
    if (l.length) bad.push(`LEFT ${allText.some(t => t.allowed) ? 'agreed' : 'unnamed'} text at ${o === TASK ? 'task' : 'factory'} ${allText.map(t => t.kind + t.token)}`); if (b.at(o).copies.has(acc)) bad.push(`COPY left at ${o}`) }
  if (b.endedNew.length) bad.push('ENDED NEW SESSION')
  return { seed, bad, done, asked: texts.length, log }
}
const sum = { rounds: 0, done: 0, kinds: {} }
for (let s = +from; s < +from + +count; s++) {
  let x; try { x = await round(s) } catch (e) { x = { seed: s, bad: ['THREW ' + (e.stack ?? e).split('\n').slice(0, 3).join(' ')], log: [] } }
  sum.rounds++; if (x.done) sum.done++
  for (const k of new Set(x.bad.map(y => y.replace(/ (?:T\d|of task p|of factory p|p\d).*?(?= slept|$)/, '').replace(/ (?:message|document|slide|title)T.*/, '')))) (sum.kinds[k] ??= []).push(s)
  if (process.env.LOG && x.bad.length || process.env.LOG === 'all') console.error(JSON.stringify({ seed: s, bad: x.bad, log: x.log }, null, 1))
}
console.log(JSON.stringify(sum)); process.exit(0)
