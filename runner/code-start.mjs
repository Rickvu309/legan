import { setTimeout as sleep } from 'node:timers/promises'
import { LeaseLost, Refused, Revoked, Unreachable } from './api.mjs'
import { builtHere, isWhole } from './git.mjs'
import { holdsCommit } from './unfinished.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { redact } from './redact.mjs'

const TRIES = 2
const AGAIN_MS = 10_000
const SHOW_MS = 3000
const WORD = /^[a-z_]{1,32}$/
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

const megabytes = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB`

const failureOf = error => error instanceof Refused ? new ProxyFailure(error.code ?? 'grant_refused', error.message) : error instanceof Unreachable || error.unheard ? new ProxyFailure('legan_unreachable', error.message) : error

function counted(emit, showMs) {
  let shownAt = performance.now()
  let shown = false
  let last = 0
  return {
    more(bytes) {
      last = bytes
      if (performance.now() - shownAt < showMs) return
      shownAt = performance.now()
      shown = true
      emit(`${megabytes(bytes)} so far`)
    },
    end() { if (shown) emit(megabytes(last)) },
  }
}

async function bringCode({ code, repo, dir, tip: findTip, secrets, signal, askCode, getCode, keep }, onBytes, againMs) {
  const tip = await findTip()
  for (let left = TRIES; ; left--) {
    try {
      const { grant } = await askCode()
      return await getCode({ code: { grant }, repo, commit: code.commit, tip, temp: dir, signal, secrets, keep, onBytes })
    } catch (error) {
      signal.throwIfAborted()
      if (error.reason !== 'proxy_busy' || left <= 1) throw error
      await sleep(againMs, undefined, { signal })
    }
  }
}

const isSound = code => HASH.test(code?.commit) && Number.isInteger(code.attempt) && code.attempt > 0 && typeof code.prompt === 'string' && code.prompt !== ''

export function startAsked(job, prompt) {
  const code = isSound(job.code) ? job.code : null
  if (!code) return { code: null, prompt: () => prompt }
  const [withCode, without] = job.from ? [prompt, code.prompt] : [code.prompt, prompt]
  return { code, prompt: from => from ? withCode : without }
}

export async function findCode(code, { repo, dir, tip, context, step, keep, againMs = AGAIN_MS, showMs = SHOW_MS }) {
  const { signal, log, emit, secrets = [], askCode, getCode } = context
  const says = start => {
    emit({ type: 'code', ...start })
    return start.how === 'commit' ? code.commit : null
  }
  const held = await holdsCommit(repo.path, code.commit)
  const here = held && (code.unfinished || await builtHere(repo.path, code.commit))
  if (here && await isWhole(repo.path, code.commit)) return says({ how: 'commit', from: 'here' })
  const shown = { id: 'legan-code', tool: 'Legan', label: `Getting the code of attempt ${code.attempt}` }
  try {
    const size = counted(detail => emit({ type: 'step', ...shown, detail }), showMs)
    await step(context, 'code', shown.label, () => bringCode({ code, repo, dir, tip, secrets, signal, askCode, getCode, keep }, size.more, againMs).finally(size.end))
    return says({ how: 'commit', from: 'computer' })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof LeaseLost || error instanceof Revoked) throw error
    const { reason: given, message, cause } = failureOf(error)
    const reason = given === 'commit_missing' && error instanceof Refused && held === false ? 'commit_gone' : given
    log(`couldn't get the code of attempt ${code.attempt} (${reason ?? 'unknown'}): ${redact(message, secrets)}${cause?.message ? `: ${redact(cause.message, secrets)}` : ''}. The build starts without it.`)
    return says({ how: 'summary', why: WORD.test(reason ?? '') ? reason : 'unknown' })
  }
}
