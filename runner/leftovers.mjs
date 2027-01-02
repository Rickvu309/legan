import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Revoked, Unreachable } from './api.mjs'
import { builtHere } from './git.mjs'
import { writePrivate } from './home.mjs'
import { validFolder } from './files.mjs'
import { holdFolder, isHeld } from './place.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { bringUnfinished, commitUnfinished, unfinishedHere } from './unfinished.mjs'
import { failureFrom } from './code.mjs'

const MARK = 'left'
const LATER = new Set(['run_going_on'])
export const SAVE_MS = 60_000

export function createLeftovers({ home, api, openPlace, signal: lifetime, log = () => {}, saveMs = SAVE_MS, most }) {
  const folder = join(home.home, 'runner-left')
  const noteAt = id => join(folder, `${id}.json`)
  const working = new Set()
  const keeping = new Map()
  const waited = new Set()
  const ending = new Set()
  const coming = new Map()

  function readNote(id) {
    try {
      return JSON.parse(readFileSync(noteAt(id), 'utf8'))
    } catch {
      return null
    }
  }

  const write = note => writePrivate(noteAt(note.run), note)

  function markOf(dir) {
    try {
      return readFileSync(join(dir, MARK), 'utf8')
    } catch {
      return null
    }
  }

  const folderOf = ({ mark }) => (existsSync(home.work) ? readdirSync(home.work) : []).map(name => join(home.work, name)).find(dir => markOf(dir) === mark) ?? null

  function forget(id) {
    const note = readNote(id)
    const dir = note && folderOf(note)
    rmSync(noteAt(id), { force: true })
    try {
      if (dir) rmSync(join(dir, MARK), { force: true })
    } catch (error) {
      log(`run ${id}: couldn’t remove the mark in its folder: ${error.message}`)
    }
  }

  function claimed(run, apart) {
    if (!validFolder(run.id) || readNote(run.id)?.mark) return
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      write({ run: run.id, lease: run.leaseToken, unstarted: true, ...(apart && { apart }) })
    } catch (error) {
      log(`run ${run.id}: couldn’t note that its agent hasn’t started: ${error.message}`)
    }
  }

  function begin(run, dir, facts) {
    if (!validFolder(run.id)) return
    const mark = randomBytes(16).toString('hex')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    writeFileSync(join(dir, MARK), mark, { mode: 0o600 })
    write({ run: run.id, lease: run.leaseToken, mark, ...facts })
  }

  function saved(id, commit) {
    const note = readNote(id)
    if (note) write({ ...note, commit, finished: true })
  }

  function away(id, { came, cut }) {
    const note = readNote(id)
    if (!note) return
    write({ ...note, away: 'not_brought' })
    const quit = () => { if (ending.has(id)) cut() }
    lifetime.addEventListener('abort', quit, { once: true })
    const settle = async () => {
      const why = await came
      const { away: _before, ...now } = readNote(id) ?? {}
      if (now.run) write(why ? { ...now, away: why } : now)
    }
    const done = settle().catch(error => log(`run ${id}: couldn’t note what came of its files: ${error.message}`)).finally(() => {
      lifetime.removeEventListener('abort', quit)
      coming.delete(id)
    })
    coming.set(id, { cut, done, order: note.order })
  }

  function instead(order) {
    for (const [id, one] of coming) if (ending.has(id) && one.order === order) one.cut()
  }

  async function save(note, contextOf, signal) {
    if (note.unstarted) return { why: 'nothing' }
    if (note.away) return { why: note.away }
    const { repo, contain, secrets, identity, code } = await contextOf(note)
    if (!repo) return { why: 'repo_missing' }
    if (note.finished) return await builtHere(repo.path, note.commit, { signal }) ? note : { why: 'commit_missing' }
    const dir = folderOf(note)
    if (!dir) return { why: 'folder_missing' }
    const place = await openPlace(repo, dir, note.branch, { signal, contain })
    const given = { folder: repo.path, objects: place.objects, identity, secrets, signal, ...(most && { most }) }
    let found = note
    if (!note.commit) {
      found = { ...note, ...await commitUnfinished(place, note, given) }
      if (!found.commit) return found
      write(found)
    }
    if (!await unfinishedHere(repo.path, found.commit, { signal })) await bringUnfinished(place, found, given)
    code?.keep(found.commit)
    return found
  }

  function keep(id, contextOf) {
    if (!keeping.has(id)) keeping.set(id, keepOne(id, contextOf).finally(() => keeping.delete(id)))
    return keeping.get(id)
  }

  async function keepOne(id, contextOf) {
    const note = readNote(id)
    if (!note) return
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(saveMs)])
    const tell = facts => api.unfinished(id, { leaseToken: note.lease, ...facts }, signal)
    try {
      await tell({})
      const found = await save(note, contextOf, signal).catch(error => {
        if (lifetime.aborted) throw error
        log(`run ${id}: couldn’t save the unfinished code: ${error.message}`)
        if (signal.aborted) return { why: 'timed_out' }
        const { reason } = error instanceof ProxyFailure ? error : failureFrom(error)
        return { why: reason === 'proxy_cut' ? 'failed' : reason }
      })
      const { commit, files, left, why, finished } = found
      const answer = commit ? { commit, ...(files && { files }), ...(finished && { finished }) } : { why: why ?? 'failed', ...(note.apart && (note.away || why === 'nothing') && { there: true }) }
      await api.unfinished(id, { leaseToken: note.lease, ...answer, ...(left && { left }) }, AbortSignal.any([lifetime, AbortSignal.timeout(saveMs)]))
      log(`run ${id}: ${commit ? `kept its unfinished code as ${commit.slice(0, 10)}` : `kept no unfinished code (${answer.why})`}.`)
      forget(id)
    } catch (error) {
      if (lifetime.aborted || error instanceof Revoked) return
      const waits = error instanceof Unreachable || LATER.has(error.code) || signal.aborted
      if (!waits) forget(id)
      if (waits && waited.has(id)) return
      waited.add(id)
      log(`run ${id}: ${waits ? 'its unfinished code waits until Legan answers' : 'its unfinished code isn’t kept'}: ${error.message}`)
    }
  }

  function track(work) {
    const done = work.catch(error => log(`Couldn’t look after an ended build: ${error.message}`)).finally(() => working.delete(done))
    working.add(done)
    return done
  }

  return {
    claimed,
    begin,
    away,
    instead,
    saved,
    forget,
    take: ({ id, ended, release, contextOf }) => track((async () => {
      ending.add(id)
      try {
        if (readNote(id)) {
          await ended
          if (lifetime.aborted) coming.get(id)?.cut()
          await coming.get(id)?.done
          if (!lifetime.aborted) await keep(id, contextOf)
        }
      } finally {
        await release().finally(() => ending.delete(id))
      }
    })()),
    sweep: ({ active, contextOf }) => track((async () => {
      for (const name of existsSync(folder) ? readdirSync(folder) : []) {
        const id = name.replace(/\.json$/, '')
        const note = readNote(id)
        if (lifetime.aborted) return
        if (active(id) || ending.has(id) || !validFolder(id)) continue
        const dir = note && folderOf(note)
        if (!note || (!dir && !note.finished && !note.unstarted)) forget(id)
        else if (!dir) await keep(id, contextOf)
        else if (!isHeld(dir)) {
          const letGo = holdFolder(dir)
          try { await keep(id, contextOf) } finally { letGo() }
        }
      }
    })()),
    working: () => [...working],
    doing: () => [...new Set([...ending, ...keeping.keys()])].map(id => [id, keeping.has(id) ? 'saving' : 'ending']),
  }
}
