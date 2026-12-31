import { spawn } from 'node:child_process'
import { userInfo } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { quiet } from './agents.mjs'
import { endTree, resolveCommand } from './launch.mjs'
import { TAILSCALE_APP } from './tailscale.mjs'

export const SIGN_IN_MS = 10 * 60_000
const LOOK_MS = 2000
const LINK_MS = 30_000
const START_MS = 20_000
const GRACE_MS = 2000
const MOST_SAID = 64 * 1024

export const SIGN_IN_REASONS = [
  'not_installed', 'not_open', 'unreadable', 'other_server', 'own_settings', 'not_allowed',
  'did_not_start', 'no_link', 'odd_link', 'needs_approval', 'not_approved', 'failed',
]

const OWN_SERVERS = new Set(['', 'https://controlplane.tailscale.com', 'https://login.tailscale.com'])
const LINK = /^https:\/\/login\.tailscale\.com\/a\/[A-Za-z0-9_-]{6,128}$/
const NOT_ALLOWED = /access denied|permission denied|operation not permitted/i
const WOULD_CHANGE = /requires mentioning all/i
const NOT_OPEN = /failed to connect|not running|isn.t running|is stopped/i

export const signInLink = value => (typeof value === 'string' && LINK.test(value) ? value : null)

const KEPT = new Set(['ControlURL', 'WantRunning', 'LoggedOut', 'OperatorUser', 'ProfileName', 'Config'])
const isEmpty = value => value === null || value === undefined || value === false || value === '' || (typeof value === 'object' && Object.values(value).every(isEmpty))

export function wouldLose(settings, { me, app }) {
  const usual = {
    RouteAll: value => value === app,
    CorpDNS: value => value === true,
    NetfilterMode: value => value === 2,
    NoStatefulFiltering: value => value === true,
    AutoUpdate: value => value?.Check === true && isEmpty({ ...value, Check: null }),
    Sync: value => value !== false,
  }
  if (!isEmpty(settings.OperatorUser) && settings.OperatorUser !== me) return true
  return Object.entries(usual).some(([key, sound]) => !sound(settings[key]))
    || Object.entries(settings).some(([key, value]) => !KEPT.has(key) && !Object.hasOwn(usual, key) && !isEmpty(value))
}

export function createBlocks(onBlock) {
  let rest = ''
  let block = ''
  return text => {
    const lines = (rest + text).split('\n')
    rest = lines.pop()
    for (const line of lines) {
      if (!block && !line.startsWith('{')) continue
      block += `${line}\n`
      if (block.length > MOST_SAID) block = ''
      if (!line.trimEnd().endsWith('}')) continue
      let read
      try {
        read = JSON.parse(block)
      } catch {
        continue
      }
      block = ''
      onBlock(read)
    }
    if (rest.length > MOST_SAID) rest = ''
  }
}

async function json(command, args) {
  const { failed, stdout } = await quiet(command, args, undefined, 5000)
  if (failed) return null
  try {
    const read = JSON.parse(stdout)
    return read?.constructor === Object ? read : null
  } catch {
    return null
  }
}

function up(command, args, { me, onBlock = () => {} }) {
  const resolved = resolveCommand(command)
  if (!resolved) return null
  const child = spawn(resolved.file, [...resolved.prefix, 'up', ...args], { env: { ...process.env, USER: me }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let complaint = ''
  child.stdout.setEncoding('utf8').on('data', createBlocks(onBlock))
  child.stderr.setEncoding('utf8').on('data', text => { complaint = (complaint + text).slice(0, MOST_SAID) })
  const ended = new Promise(ok => {
    child.once('error', () => ok('failed'))
    child.once('close', code => {
      if (code === 0) return ok(null)
      ok(NOT_ALLOWED.test(complaint) ? 'not_allowed' : WOULD_CHANGE.test(complaint) ? 'own_settings' : NOT_OPEN.test(complaint) ? 'not_open' : 'failed')
    })
  })
  return { ended, end: () => endTree(child, GRACE_MS) }
}

export function createTailscaleSignIn({
  network, tell, onChange = () => {}, log = () => {}, signal, now = Date.now, platform = process.platform, me = userInfo().username, root = process.getuid?.() === 0,
  signInMs = SIGN_IN_MS, lookMs = LOOK_MS, linkMs = LINK_MS, startMs = START_MS,
}) {
  let going = null

  async function flow(say) {
    let until = now() + signInMs
    const command = network.program?.()
    const left = () => !signal?.aborted && now() < until
    const pause = () => sleep(lookMs, null, { signal }).catch(() => {})
    const state = async () => (await network.state()).tailscale
    const settled = found => ({ running: 'joined', missing: 'not_installed', needs_approval: 'needs_approval' })[found] ?? null
    if (!command) return 'unreadable'
    const pending = async () => signInLink((await json(command, ['status', '--json', '--peers=false']))?.AuthURL)

    async function waited(ended = null) {
      let over
      const watched = async () => { over = await ended }
      void watched()
      while (left()) {
        const found = settled(await state())
        if (found) return found
        if (over) return over
        await pause()
      }
      return 'not_approved'
    }

    async function start() {
      const run = up(command, [], { me })
      if (!run) return 'not_installed'
      const reason = await Promise.race([run.ended, sleep(startMs, null, { signal }).catch(() => null)])
      run.end()
      return reason
    }

    async function signIn() {
      const { promise: heard, resolve: hear } = Promise.withResolvers()
      until = now() + signInMs
      const run = up(command, ['--json', `--timeout=${Math.ceil(signInMs / 1000)}s`], { me, onBlock(block) {
        if (block.AuthURL) hear({ link: signInLink(block.AuthURL), odd: true })
        else if (block.BackendState === 'Running' || block.BackendState === 'NeedsMachineAuth') hear({})
      } })
      if (!run) return 'not_installed'
      try {
        const first = await Promise.race([heard, run.ended.then(reason => ({ reason: reason ?? 'failed' })), sleep(linkMs, { reason: 'no_link' }, { signal }).catch(() => ({ reason: 'failed' }))])
        const link = first.link ?? (first.reason === 'no_link' ? await pending() : null)
        if (first.reason && !link) return settled(await state()) ?? first.reason
        if (first.odd && !link) return 'odd_link'
        if (link) await say({ step: 'link', link }, left)
        return await waited(run.ended)
      } finally {
        run.end()
      }
    }

    let started = false
    let asked = false
    while (left()) {
      const found = await state()
      const end = settled(found)
      if (end) return end
      if (found === 'unreadable') return 'unreadable'
      const settings = await json(command, ['debug', 'prefs'])
      if (!settings) return found === 'stopped' ? 'not_open' : 'unreadable'
      if (!OWN_SERVERS.has(settings.ControlURL ?? '')) return 'other_server'
      const allowed = platform !== 'linux' || root || settings.OperatorUser === me
      const known = !!settings.Config?.UserProfile?.LoginName
      const lost = wouldLose(settings, { me, app: command === TAILSCALE_APP })
      const off = found === 'stopped'
      if (allowed && off && started) return 'did_not_start'
      if (allowed && off && known) {
        started = true
        const reason = await start()
        if (reason) return reason
        continue
      }
      if (allowed && !lost) return signIn()
      const waiting = off ? null : await pending()
      if (waiting) {
        await say({ step: 'link', link: waiting }, left)
        return waited()
      }
      if (allowed) return 'own_settings'
      if (!asked) await say({ step: 'needs_rights' }, left)
      asked = true
      await pause()
    }
    return asked ? 'not_allowed' : 'not_approved'
  }

  async function run(first) {
    let turn = Promise.resolve()
    const inTurn = send => {
      const sent = turn.then(send)
      turn = sent.catch(() => {})
      return sent
    }
    const mine = { request: first, repeat: null }
    going = mine
    const say = (said, left) => {
      const send = () => inTurn(async () => {
        const counts = () => mine.repeat === send && left()
        while (counts()) {
          const { request } = mine
          try {
            return await tell({ request, ...said }, counts)
          } catch (error) {
            if (error.code !== 'sign_in_over' || mine.request === request) throw error
          }
        }
      })
      mine.repeat = send
      return send()
    }
    let result
    try {
      result = await flow(say)
    } catch (error) {
      result = error.code === 'sign_in_over' ? null : 'failed'
    }
    going = null
    mine.repeat = null
    if (!result || signal?.aborted) return
    log(`Tailscale: ${result === 'joined' ? 'this computer is connected.' : `the sign-in that was asked for in Legan has ended (${result}).`}`)
    if (result === 'joined' || result === 'needs_approval') await onChange()
    await inTurn(() => tell({ request: mine.request, ...(result === 'joined' ? { step: 'joined' } : { step: 'failed', reason: result }) }))
  }

  return {
    begin(request) {
      if (going) going.request = request
      void (going ? going.repeat?.() : run(request))?.catch(error => {
        if (error.code !== 'sign_in_over') log(`Couldn’t tell Legan how the Tailscale sign-in went (${error.code ?? error.name}).`)
      })
    },
    going: () => going !== null,
  }
}
