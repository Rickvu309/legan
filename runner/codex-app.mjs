import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { killTree, launch, WINDOWS } from './launch.mjs'
import { within } from './restart.mjs'

const ANSWER_MS = 10_000
const LONGEST_MS = 60_000
const TURN_MS = 120_000
const KILL_MS = 1000
const read = text => { try { return JSON.parse(text) } catch { return null } }

const asking = new Map()
const closings = new Map()

function closing(command) {
  if (!closings.has(command)) closings.set(command, new AbortController())
  return closings.get(command)
}

export const openCodex = command => closings.delete(command)

export async function closeCodex(command, ms) {
  const question = asking.get(command)
  closing(command).abort()
  if (!question) return
  if (await within(question.ended, ms)) return
  await question.kill()
  await within(question.ended, KILL_MS)
}

async function turnOf(command, stop, turnMs) {
  const stopped = Promise.withResolvers()
  const tell = () => stopped.resolve(true)
  stop.addEventListener('abort', tell, { once: true })
  const last = performance.now() + turnMs
  try {
    while (asking.has(command) && !stop.aborted) if (!await within(Promise.race([asking.get(command).ended, stopped.promise]), Math.max(0, last - performance.now()))) return false
    return !stop.aborted
  } finally {
    stop.removeEventListener('abort', tell)
  }
}

async function ask(command, args, cwd, { turnMs = TURN_MS, answerMs = ANSWER_MS, longestMs = LONGEST_MS, signal }, hear) {
  const stop = AbortSignal.any([closing(command).signal, ...(signal ? [signal] : [])])
  if (!await turnOf(command, stop, turnMs)) return null
  const started = launch(command, args, { cwd, detached: !WINDOWS, stdio: ['pipe', 'pipe', 'ignore'] })
  if (!started) return { heard: null }
  const { child } = started
  const over = Promise.withResolvers()
  const gaveUp = Promise.withResolvers()
  const finish = () => { gaveUp.resolve(null); child.stdin.end() }
  const signalGroup = name => { try { process.kill(-child.pid, name) } catch {} }
  const kill = async () => {
    if (WINDOWS) return killTree(child.pid)
    signalGroup('SIGTERM')
    await sleep(KILL_MS)
    signalGroup('SIGKILL')
  }
  const timer = setTimeout(kill, longestMs)
  const question = { ended: over.promise, kill }
  asking.set(command, question)
  for (const end of ['error', 'exit']) child.once(end, () => {
    clearTimeout(timer)
    if (asking.get(command) === question) asking.delete(command)
    over.resolve(true)
  })
  child.stdin.on('error', () => {})
  stop.addEventListener('abort', finish, { once: true })
  try {
    const heard = await within(Promise.race([hear(child), gaveUp.promise]), answerMs) ?? null
    return heard === null && stop.aborted ? null : { heard }
  } finally {
    stop.removeEventListener('abort', finish)
    finish()
  }
}

export const codexAsker = times => async (command, cwd, ...questions) => {
  const answers = []
  const asked = await ask(command, ['app-server'], cwd, times, child => new Promise(ok => {
    const say = message => child.stdin.write(`${JSON.stringify(message)}\n`)
    let waiting = questions.length
    child.once('error', ok)
    child.once('close', ok)
    createInterface({ input: child.stdout }).on('line', line => {
      const message = read(line)
      if (message?.id === 1) {
        say({ method: 'initialized' })
        questions.forEach(([method, params], i) => say({ id: i + 2, method, params }))
      } else if (message?.id >= 2) {
        answers[message.id - 2] = message.result
        if (--waiting === 0) ok(true)
      }
    })
    say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legan', version: '1' } } })
  }))
  return asked && answers
}

export const askCodex = codexAsker({})

export async function usesOwnProvider(command, cwd, times = {}) {
  const answers = await codexAsker(times)(command, cwd, ['account/read', { refreshToken: false }])
  return answers && answers[0]?.requiresOpenaiAuth === false
}

export const codexPrints = async (command, args, cwd, times) => (await ask(command, args, cwd, times, child => new Promise(ok => {
  const pieces = []
  child.stdin.end()
  child.stdout.on('data', piece => pieces.push(piece))
  child.once('error', () => ok(null))
  child.once('close', code => ok(code === 0 ? String(Buffer.concat(pieces)) : null))
})))?.heard ?? null
