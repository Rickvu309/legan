import { setTimeout as sleep } from 'node:timers/promises'
import { LeaseLost, Refused, Revoked, Unreachable } from './api.mjs'
import { builtHere } from './git.mjs'
import { unfinishedHere } from './unfinished.mjs'
import { ProxyFailure } from './proxy-wire.mjs'
import { redact } from './redact.mjs'

const TRIES = 2
const AGAIN_MS = 10_000
const SHOW_MS = 3000
const WORD = /^[a-z_]{1,32}$/
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

const megabytes = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MB so far`

const failureOf = error => error instanceof Refused ? new ProxyFailure(error.code ?? 'grant_refused', error.message) : error instanceof Unreachable ? new ProxyFailure('grant_refused', error.message) : error

function counted(emit) {
  let shownAt = performance.now()
  return bytes => {
    if (performance.now() - shownAt < SHOW_MS) return
    shownAt = performance.now()
    emit(megabytes(bytes))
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

export async function findCode(code, { repo, dir, tip, context, step, keep, againMs = AGAIN_MS }) {
  const { signal, log, emit, secrets = [], askCode, getCode } = context
  const says = start => {
    emit({ type: 'code', ...start })
    return start.how === 'commit' ? code.commit : null
  }
  if (await builtHere(repo.path, code.commit) || (code.unfinished && await unfinishedHere(repo.path, code.commit))) return says({ how: 'commit', from: 'here' })
  const shown = { id: 'legan-code', tool: 'Legan', label: `Getting the code of attempt ${code.attempt}` }
  try {
    await step(context, 'code', shown.label, () => bringCode({ code, repo, dir, tip, secrets, signal, askCode, getCode, keep }, counted(detail => emit({ type: 'step', ...shown, detail })), againMs))
    return says({ how: 'commit', from: 'computer' })
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof LeaseLost || error instanceof Revoked) throw error
    const { reason, message, cause } = failureOf(error)
    log(`couldn't get the code of attempt ${code.attempt} (${reason ?? 'unknown'}): ${redact(message, secrets)}${cause?.message ? `: ${redact(cause.message, secrets)}` : ''}. The build starts without it.`)
    return says({ how: 'summary', why: WORD.test(reason ?? '') ? reason : 'unknown' })
  }
}
