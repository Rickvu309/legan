import { createInterface } from 'node:readline'
import { killTree, launch, WINDOWS } from './launch.mjs'
import { within } from './restart.mjs'

const ANSWER_MS = 10_000
const LONGEST_MS = 60_000
const KILL_MS = 1000
const read = text => { try { return JSON.parse(text) } catch { return null } }

const asking = new Map()
const closed = new Set()

export const openCodex = command => closed.delete(command)

export async function closeCodex(command, ms) {
  closed.add(command)
  const question = asking.get(command)
  if (!question) return
  question.finish()
  if (await within(question.ended, ms)) return
  question.kill()
  await within(question.ended, KILL_MS * 2)
}

async function ask(command, args, cwd, { answerMs = ANSWER_MS, longestMs = LONGEST_MS, signal }, hear) {
  const last = performance.now() + answerMs
  while (asking.has(command)) if (!await within(asking.get(command).ended, Math.max(0, last - performance.now()))) return null
  if (closed.has(command) || signal?.aborted) return null
  const started = launch(command, args, { cwd, detached: !WINDOWS, stdio: ['pipe', 'pipe', 'ignore'] })
  if (!started) return null
  const { child } = started
  const over = Promise.withResolvers()
  const gaveUp = Promise.withResolvers()
  const finish = () => { gaveUp.resolve(null); child.stdin.end() }
  const kill = () => (WINDOWS ? killTree(child.pid) : child.kill('SIGKILL'))
  const timer = setTimeout(kill, longestMs)
  const question = { ended: over.promise, finish, kill }
  asking.set(command, question)
  for (const end of ['error', 'exit']) child.once(end, () => {
    clearTimeout(timer)
    if (asking.get(command) === question) asking.delete(command)
    over.resolve(true)
  })
  child.stdin.on('error', () => {})
  signal?.addEventListener('abort', finish, { once: true })
  try {
    return await within(Promise.race([hear(child), gaveUp.promise]), answerMs) ?? null
  } finally {
    signal?.removeEventListener('abort', finish)
    finish()
  }
}

export const codexAsker = times => async (command, cwd, ...questions) => {
  const answers = []
  await ask(command, ['app-server'], cwd, times, child => new Promise(ok => {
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
        if (--waiting === 0) ok()
      }
    })
    say({ id: 1, method: 'initialize', params: { clientInfo: { name: 'legan', version: '1' } } })
  }))
  return answers
}

export const askCodex = codexAsker({})

export async function usesOwnProvider(command, cwd) {
  const [answer] = await askCodex(command, cwd, ['account/read', { refreshToken: false }])
  return answer?.requiresOpenaiAuth === false
}

export const codexPrints = (command, args, cwd, times) => ask(command, args, cwd, times, child => new Promise(ok => {
  const pieces = []
  child.stdin.end()
  child.stdout.on('data', piece => pieces.push(piece))
  child.once('error', () => ok(null))
  child.once('close', code => ok(code === 0 ? String(Buffer.concat(pieces)) : null))
}))
